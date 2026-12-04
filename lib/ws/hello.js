'use strict';
const boards = require('../boards');
const { newSecret, hashSecret, matchesHash } = require('../secrets');
const { listLiveItems, listDeletedItems, wireItems } = require('../items');
const { logActivity, listActivity } = require('../activity');
const { helloKind } = require('../../schemas/ws');
const { LIMITS } = require('./limits');
const { expireLeases } = require('./leases');
const { boardWire } = require('./boardEvents');
const { broadcast } = require('./broadcast');

const INVALID = { error: 'invalid' };

function teamOf({ db, presence }, boardId) {
  return boards
    .listParticipants(db, boardId)
    .map((p) => ({ ...p, online: presence.isOnline(boardId, p.id) }));
}

function broadcastTeam(ctx, boardId, options) {
  broadcast(ctx, boardId, { type: 'team', team: teamOf(ctx, boardId) }, options);
}

// Every credential failure is `invalid`, except a team hello on a locked board, whose
// secret no longer matches: that is `locked`.
function checkCredentials(db, board, msg) {
  let participant = null;
  if (msg.participantToken !== undefined) {
    participant = boards.findParticipantByToken(db, board.id, hashSecret(msg.participantToken));
    if (!participant) return INVALID;
  }
  if (msg.teamSecret !== undefined && !matchesHash(msg.teamSecret, board.team_hash)) {
    return board.locked === 1 && helloKind(msg) === 'member' ? { error: 'locked' } : INVALID;
  }
  const fac = msg.facilitatorSecret;
  if (fac !== undefined && !matchesHash(fac, board.facilitator_hash)) return INVALID;
  return { participant };
}

// Facilitators are admitted past the online cap; the ever and socket caps still apply.
function exemptFromFull(db, kind, participant) {
  if (kind === 'facilitator') return true;
  return participant !== null && boards.isFacilitator(db, participant.id);
}

function admissionError({ db, presence }, board, kind, participant) {
  if (participant && presence.isOnline(board.id, participant.id)) {
    const sockets = presence.socketCount(board.id, participant.id);
    return sockets >= LIMITS.socketsPerParticipant ? 'too_many_sockets' : null;
  }
  if (presence.onlineCount(board.id) < LIMITS.connectedPerBoard) return null;
  return exemptFromFull(db, kind, participant) ? null : 'full';
}

// The participant row and its `joined` entry commit together or not at all.
function createParticipant({ db, now }, board, msg) {
  const token = newSecret();
  const at = now();
  try {
    return db.transaction(() => {
      const { id } = boards.addParticipant(db, {
        boardId: board.id,
        tokenHash: hashSecret(token),
        name: msg.name,
        isFacilitator: msg.facilitatorSecret !== undefined,
        now: at,
      });
      const entry = logActivity(db, { boardId: board.id, actorId: id, kind: 'joined', now: at });
      return { participantId: id, participantToken: token, entry };
    })();
  } catch (err) {
    if (err instanceof boards.BoardFullError) return { error: 'full' };
    throw err;
  }
}

function establish(ctx, board, msg, participant) {
  if (!participant) return createParticipant(ctx, board, msg);
  if (msg.facilitatorSecret !== undefined) boards.promoteToFacilitator(ctx.db, participant.id);
  return { participantId: participant.id };
}

// msg has passed the hello schema. Returns { error } or
// { board, participantId, participantToken?, entry? }; entry is the `joined` row of a first join.
function admitHello(ctx, msg) {
  const board = boards.getBoard(ctx.db, msg.boardId);
  if (!board) return INVALID;
  if (boards.isExpired(board, ctx.now())) return { error: 'expired' };
  const cred = checkCredentials(ctx.db, board, msg);
  if (cred.error) return cred;
  const error = admissionError(ctx, board, helloKind(msg), cred.participant);
  if (error) return { error };
  const joined = establish(ctx, board, msg, cred.participant);
  return joined.error ? joined : { board, ...joined };
}

// A facilitator may restore any deleted item; anyone else only their own.
function restorableBy(db, boardId, session) {
  const deleted = listDeletedItems(db, boardId);
  if (session.isFacilitator) return deleted;
  return deleted.filter((item) => item.author_id === session.participantId);
}

// One synchronous read, so the snapshot matches `revision` and later events follow it.
function boardState(ctx, boardId, session) {
  const { db } = ctx;
  return {
    revision: boards.getBoard(db, boardId).revision,
    items: wireItems(db, boardId, listLiveItems(db, boardId)),
    deleted: wireItems(db, boardId, restorableBy(db, boardId, session)),
    activity: listActivity(db, boardId),
    holds: ctx.holds.snapshot(boardId),
    edits: ctx.edits.snapshot(boardId),
  };
}

// ws is the socket being welcomed; it is spared lease events its snapshot already covers.
function welcomeMessage(ctx, { board, participantId, participantToken }, ws) {
  expireLeases(ctx, ws);
  return {
    type: 'welcome',
    participantId,
    ...(participantToken ? { participantToken } : {}),
    board: boardWire(board, ctx.now()),
    team: teamOf(ctx, board.id),
    ...boardState(ctx, board.id, createSession(ctx.db, board.id, participantId)),
  };
}

// Role is read from the database on every access, never cached on the socket.
function createSession(db, boardId, participantId) {
  return {
    boardId,
    participantId,
    get isFacilitator() {
      return boards.isFacilitator(db, participantId);
    },
  };
}

module.exports = { admitHello, welcomeMessage, teamOf, broadcastTeam, createSession };

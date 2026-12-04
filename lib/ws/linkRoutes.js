'use strict';
const boards = require('../boards');
const moderation = require('../moderation');
const { matchesHash } = require('../secrets');
const { send } = require('./broadcast');
const { broadcastBoard } = require('./boardEvents');
const { broadcastTeam } = require('./hello');
const { failSocket } = require('./teardown');
const { mutate } = require('./mutate');
const { releaseForbiddenEdits } = require('./editRoutes');
const { Refusal, commit, log, activity, publish, requireFacilitator } = require('./routeKit');

const linkGenOf = (board) => ({ team: board.team_gen, facilitator: board.facilitator_gen });

// The only way a secret leaves the server. Recipients are read from the database at call
// time, so call it after the commit; ref goes to the requesting socket alone.
function sendSecrets(ctx, conn, ref, secrets) {
  const { boardId } = conn.session;
  const event = {
    type: 'secrets',
    ...secrets,
    linkGen: linkGenOf(boards.getBoard(ctx.db, boardId)),
  };
  const current = new Set(moderation.facilitatorIds(ctx.db, boardId));
  for (const [participantId, sockets] of ctx.presence.people(boardId)) {
    if (!current.has(participantId)) continue;
    sockets.forEach((ws) =>
      send(ws, ws === conn.ws && ref !== undefined ? { ...event, ref } : event),
    );
  }
}

function closeParticipants(ctx, boardId, participantIds, code) {
  const people = ctx.presence.people(boardId);
  participantIds.forEach((id) =>
    [...(people.get(id) ?? [])].forEach((ws) => failSocket(ws, code, 1008)),
  );
}

function lock(db, boardId) {
  if (!moderation.lockBoard(db, boardId)) throw new Refusal('already_locked');
  return { kind: 'locked', secrets: { teamSecret: null } };
}

// Share only recovers a locked board; an open board's stored link still works. It is a
// compare-and-set on the team generation the requester last saw, so racing or repeated
// shares issue one link and the rest learn the current generation.
function share(db, boardId, msg) {
  const board = boards.getBoard(db, boardId);
  if (board.locked !== 1) throw new Refusal('not_locked');
  if (board.team_gen !== msg.teamGen) throw new Refusal('stale', { linkGen: linkGenOf(board) });
  return { kind: 'link_issued', secrets: { teamSecret: moderation.issueTeamSecret(db, boardId) } };
}

function teamLinkRoute(apply) {
  return (ctx, conn, msg) => {
    if (!requireFacilitator(conn, msg)) return undefined;
    const done = commit(ctx, conn, msg, () => {
      const { kind, secrets } = apply(ctx.db, conn.session.boardId, msg);
      return { secrets, entries: [log(ctx, conn, { kind })] };
    });
    if (!done) return undefined;
    sendSecrets(ctx, conn, msg.ref, done.result.secrets);
    broadcastBoard(ctx, conn.session.boardId);
    return publish(ctx, conn, undefined, activity(done.result.entries));
  };
}

// Order matters: demoted editors see edit_ended before their sockets close.
function onRegenerate(ctx, conn, msg) {
  if (!requireFacilitator(conn, msg)) return;
  const { boardId, participantId } = conn.session;
  const { result } = mutate(ctx, boardId, () => ({
    demoted: moderation.facilitatorIds(ctx.db, boardId).filter((id) => id !== participantId),
    facilitatorSecret: moderation.rotateFacilitator(ctx.db, boardId, [participantId]),
  }));
  releaseForbiddenEdits(ctx, boardId);
  closeParticipants(ctx, boardId, result.demoted, 'role_revoked');
  sendSecrets(ctx, conn, msg.ref, { facilitatorSecret: result.facilitatorSecret });
  broadcastBoard(ctx, boardId);
  broadcastTeam(ctx, boardId);
}

const checked = (secret, hash) => (secret === undefined ? null : matchesHash(secret, hash));

function onCheckLinks(ctx, conn, msg) {
  if (!requireFacilitator(conn, msg)) return;
  const board = boards.getBoard(ctx.db, conn.session.boardId);
  const reply = {
    type: 'links_checked',
    team: checked(msg.teamSecret, board.team_hash),
    facilitator: checked(msg.facilitatorSecret, board.facilitator_hash),
    linkGen: linkGenOf(board),
  };
  send(conn.ws, msg.ref === undefined ? reply : { ...reply, ref: msg.ref });
}

const linkRoutes = {
  lock: teamLinkRoute(lock),
  share: teamLinkRoute(share),
  regenerate_facilitator: onRegenerate,
  check_links: onCheckLinks,
};

module.exports = { linkRoutes, sendSecrets, closeParticipants };

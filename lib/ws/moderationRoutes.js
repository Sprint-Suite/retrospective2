'use strict';
const moderation = require('../moderation');
const { refuse } = require('./broadcast');
const { broadcastBoard } = require('./boardEvents');
const { broadcastTeam } = require('./hello');
const { releaseParticipantLeases } = require('./leases');
const { releaseForbiddenEdits } = require('./editRoutes');
const { sendSecrets, closeParticipants } = require('./linkRoutes');
const { Refusal, commit, log, activity, publish, requireFacilitator } = require('./routeKit');

// Removing a facilitator rotates the facilitator secret, keeping every other facilitator.
function removeInTransaction(ctx, conn, targetId) {
  const { boardId } = conn.session;
  const removed = moderation.removeParticipant(ctx.db, boardId, targetId);
  if (removed === null) throw new Refusal('gone');
  const entries = [log(ctx, conn, { kind: 'removed', detail: { name: removed.name } })];
  if (!removed.wasFacilitator) return { entries };
  const keep = moderation.facilitatorIds(ctx.db, boardId);
  return { entries, facilitatorSecret: moderation.rotateFacilitator(ctx.db, boardId, keep) };
}

// Order matters: leases end, then the removed sockets close, then secrets go out.
function onRemove(ctx, conn, msg) {
  if (!requireFacilitator(conn, msg)) return undefined;
  const { boardId, participantId } = conn.session;
  const targetId = msg.participantId;
  if (targetId === participantId) return refuse(conn, 'forbidden', { ref: msg.ref });
  const done = commit(ctx, conn, msg, () => removeInTransaction(ctx, conn, targetId));
  if (!done) return undefined;
  const { entries, facilitatorSecret } = done.result;
  releaseParticipantLeases(ctx, boardId, targetId);
  closeParticipants(ctx, boardId, [targetId], 'removed');
  if (facilitatorSecret !== undefined) {
    releaseForbiddenEdits(ctx, boardId);
    sendSecrets(ctx, conn, undefined, { facilitatorSecret });
    broadcastBoard(ctx, boardId);
  }
  broadcastTeam(ctx, boardId, { ref: msg.ref, origin: conn.ws });
  return publish(ctx, conn, undefined, activity(entries));
}

module.exports = { moderationRoutes: { remove_participant: onRemove } };

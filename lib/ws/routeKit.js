'use strict';
const { getItem } = require('../items');
const { logActivity } = require('../activity');
const { broadcast, refuse } = require('./broadcast');
const { mutate } = require('./mutate');

// Thrown inside a commit() to roll it back and refuse the request instead.
class Refusal extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// Leases are keyed by item id alone, so this board-scoped lookup is what keeps a
// socket on its own board; call it before any Leases method.
const itemOf = (ctx, conn, msg) => getItem(ctx.db, conn.session.boardId, msg.itemId);
const isLive = (item) => item !== null && item.deleted_at === null;

const refuseItem = (conn, code, msg) => refuse(conn, code, { ref: msg.ref, itemId: msg.itemId });

function log(ctx, conn, { kind, item = null, detail = null }) {
  const { boardId, participantId } = conn.session;
  return logActivity(ctx.db, {
    boardId,
    actorId: participantId,
    kind,
    item,
    detail,
    now: ctx.now(),
  });
}

// mutate(), with a Refusal thrown by fn sent to the requester; null when refused.
function commit(ctx, conn, msg, fn) {
  try {
    return mutate(ctx, conn.session.boardId, fn);
  } catch (err) {
    if (!(err instanceof Refusal)) throw err;
    refuseItem(conn, err.code, msg);
    return null;
  }
}

const activity = (entries) => entries.map((entry) => ({ type: 'activity', entry }));

// Broadcasts events in order; only the first echoes ref, and only to the sender.
function publish(ctx, conn, ref, events) {
  const { boardId } = conn.session;
  events.forEach((event, i) =>
    broadcast(ctx, boardId, event, i === 0 ? { ref, origin: conn.ws } : {}),
  );
}

module.exports = { Refusal, itemOf, isLive, refuseItem, log, commit, activity, publish };

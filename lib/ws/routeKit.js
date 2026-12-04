'use strict';
const { getItem } = require('../items');
const { logActivity } = require('../activity');
const { broadcast, refuse, send } = require('./broadcast');
const { mutate } = require('./mutate');
const { moveLease } = require('./leases');

// Thrown inside a commit() to roll it back and refuse the request instead.
// `extra` is sent with the refusal, e.g. { linkGen }.
class Refusal extends Error {
  constructor(code, extra = {}) {
    super(code);
    this.code = code;
    this.extra = extra;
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
    refuse(conn, err.code, { ...err.extra, ref: msg.ref, itemId: msg.itemId });
    return null;
  }
}

// True for a facilitator; otherwise refuses `forbidden` and returns false.
function requireFacilitator(conn, msg) {
  if (conn.session.isFacilitator) return true;
  refuse(conn, 'forbidden', { ref: msg.ref });
  return false;
}

const activity = (entries) => entries.map((entry) => ({ type: 'activity', entry }));

// Broadcasts events in order; only the first echoes ref, and only to the sender.
function publish(ctx, conn, ref, events) {
  const { boardId } = conn.session;
  events.forEach((event, i) =>
    broadcast(ctx, boardId, event, i === 0 ? { ref, origin: conn.ws } : {}),
  );
}

// Claims the `kind` lease on a board-checked msg.itemId, refusing `busy` if another
// socket has it. The holder's repeat claim renews and is confirmed to the sender alone.
function claim(ctx, conn, msg, { kind, event, busy }) {
  const holder = ctx[kind].holder(msg.itemId);
  if (holder === conn) {
    ctx[kind].renew(conn, msg.itemId, ctx.now());
    return send(conn.ws, msg.ref === undefined ? event : { ...event, ref: msg.ref });
  }
  if (holder !== null) return refuseItem(conn, busy, msg);
  moveLease(ctx, kind, conn, msg.itemId);
  return publish(ctx, conn, msg.ref, [event]);
}

module.exports = {
  Refusal,
  itemOf,
  isLive,
  refuseItem,
  log,
  commit,
  requireFacilitator,
  activity,
  publish,
  claim,
};

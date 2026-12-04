'use strict';
const { broadcast } = require('./broadcast');

// Short-lived, in-memory claims on items, one holder socket per item. Item ids
// are unique across boards; callers check the item is on the socket's board
// before acquiring. Only expire() removes a lapsed record.
class Leases {
  constructor(ttlMs) {
    this.ttlMs = ttlMs;
    this.records = new Map();
  }

  acquire(conn, itemId, now) {
    const held = this.records.get(itemId);
    if (held && held.conn !== conn) return false;
    const { boardId, participantId } = conn.session;
    const until = now + this.ttlMs;
    this.records.set(itemId, { boardId, itemId, conn, by: participantId, until });
    return true;
  }

  renew(conn, itemId, now) {
    const held = this.records.get(itemId);
    if (!held || held.conn !== conn) return false;
    held.until = now + this.ttlMs;
    return true;
  }

  holder(itemId) {
    return this.records.get(itemId)?.conn ?? null;
  }

  release(itemId) {
    const held = this.records.get(itemId) ?? null;
    this.records.delete(itemId);
    return held;
  }

  removeWhere(predicate) {
    const removed = [...this.records.values()].filter(predicate);
    removed.forEach((r) => this.records.delete(r.itemId));
    return removed;
  }

  // conn's records on any item other than itemId, removed.
  releaseOthers(conn, itemId) {
    return this.removeWhere((r) => r.conn === conn && r.itemId !== itemId);
  }

  releaseParticipant(boardId, participantId) {
    return this.removeWhere((r) => r.boardId === boardId && r.by === participantId);
  }

  releaseConn(conn) {
    return this.removeWhere((r) => r.conn === conn);
  }

  expire(now) {
    return this.removeWhere((r) => r.until <= now);
  }

  snapshot(boardId) {
    return [...this.records.values()]
      .filter((r) => r.boardId === boardId)
      .map(({ itemId, by }) => ({ itemId, by }));
  }
}

function announce(ctx, type, records, except) {
  records.forEach(({ boardId, itemId, by }) =>
    broadcast(ctx, boardId, { type, itemId, by }, { except }),
  );
}

// except: a socket about to be welcomed, whose snapshot already reflects the expiry.
function expireLeases(ctx, except) {
  const now = ctx.now();
  announce(ctx, 'released', ctx.holds.expire(now), except);
  announce(ctx, 'edit_ended', ctx.edits.expire(now), except);
}

function releaseConnLeases(ctx, conn) {
  announce(ctx, 'released', ctx.holds.releaseConn(conn));
  announce(ctx, 'edit_ended', ctx.edits.releaseConn(conn));
}

function releaseParticipantLeases(ctx, boardId, participantId) {
  announce(ctx, 'released', ctx.holds.releaseParticipant(boardId, participantId));
  announce(ctx, 'edit_ended', ctx.edits.releaseParticipant(boardId, participantId));
}

// Unannounced: the board's sockets are about to be closed.
function releaseBoardLeases(ctx, boardId) {
  ctx.holds.removeWhere((r) => r.boardId === boardId);
  ctx.edits.removeWhere((r) => r.boardId === boardId);
}

const ENDED = { holds: 'released', edits: 'edit_ended' };

// One lease of each kind per socket: grants itemId after ending and announcing
// conn's lease on any other item. kind is 'holds' or 'edits'.
function moveLease(ctx, kind, conn, itemId) {
  announce(ctx, ENDED[kind], ctx[kind].releaseOthers(conn, itemId));
  return ctx[kind].acquire(conn, itemId, ctx.now());
}

module.exports = {
  Leases,
  expireLeases,
  releaseConnLeases,
  releaseParticipantLeases,
  releaseBoardLeases,
  moveLease,
};

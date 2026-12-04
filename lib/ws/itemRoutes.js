'use strict';
const items = require('../items');
const { columnOf } = require('../geometry');
const { broadcast } = require('./broadcast');
const { moveLease } = require('./leases');
const { mutate } = require('./mutate');
const { canChangeText } = require('./permissions');
const {
  Refusal,
  itemOf,
  isLive,
  refuseItem,
  log,
  commit,
  activity,
  publish,
  claim,
} = require('./routeKit');

const MAX_LIVE = 300;
const KEEP_DELETED = 500;

function ensureRoom(db, boardId) {
  if (items.countLive(db, boardId) >= MAX_LIVE) throw new Refusal('board_full');
}

const sameGeometry = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

function create(ctx, conn, msg) {
  const { boardId, participantId } = conn.session;
  const done = commit(ctx, conn, msg, () => {
    ensureRoom(ctx.db, boardId);
    const item = items.createItem(ctx.db, {
      boardId,
      kind: msg.kind,
      authorId: participantId,
      geometry: msg,
      now: ctx.now(),
    });
    return { item, entries: [log(ctx, conn, { kind: 'created', item })] };
  });
  if (!done) return;
  const { rev, result } = done;
  const { id } = result.item;
  publish(ctx, conn, msg.ref, [
    { type: 'item_created', item: items.wireItem(ctx.db, result.item), rev },
  ]);
  moveLease(ctx, 'edits', conn, id);
  const editing = { type: 'editing', itemId: id, by: participantId };
  publish(ctx, conn, undefined, [editing, ...activity(result.entries)]);
}

function hold(ctx, conn, msg) {
  if (!isLive(itemOf(ctx, conn, msg))) return refuseItem(conn, 'gone', msg);
  const event = { type: 'held', itemId: msg.itemId, by: conn.session.participantId };
  return claim(ctx, conn, msg, { kind: 'holds', event, busy: 'held' });
}

// Silent on every failure: drags are frequent and a refusal per frame would flood the sender.
function drag(ctx, conn, msg) {
  if (!isLive(itemOf(ctx, conn, msg))) return;
  if (!ctx.holds.renew(conn, msg.itemId, ctx.now())) return;
  const { itemId, x, y, w, h } = msg;
  const event = { type: 'dragging', itemId, x, y, w, h };
  broadcast(ctx, conn.session.boardId, event, { except: conn.ws });
}

function moveEntries(ctx, conn, before, after) {
  const entries = [];
  const from = columnOf(before);
  const to = columnOf(after);
  if (from !== to)
    entries.push(log(ctx, conn, { kind: 'moved', item: after, detail: { from, to } }));
  if (before.w !== after.w || before.h !== after.h)
    entries.push(log(ctx, conn, { kind: 'resized', item: after }));
  return entries;
}

function move(ctx, conn, item, geometry) {
  items.setGeometry(ctx.db, item, geometry);
  const moved = items.getItem(ctx.db, item.board_id, item.id);
  return { item: moved, entries: moveEntries(ctx, conn, item, moved) };
}

function release(ctx, conn, msg) {
  const item = itemOf(ctx, conn, msg);
  if (!isLive(item)) return refuseItem(conn, 'gone', msg);
  if (ctx.holds.holder(item.id) !== conn) return refuseItem(conn, 'not_held', msg);
  const released = { type: 'released', itemId: item.id, by: conn.session.participantId };
  if (sameGeometry(item, msg)) {
    ctx.holds.release(item.id);
    return publish(ctx, conn, msg.ref, [released]);
  }
  const { rev, result } = mutate(ctx, item.board_id, () => move(ctx, conn, item, msg));
  ctx.holds.release(item.id);
  const moved = { type: 'item_moved', item: items.wireItem(ctx.db, result.item), rev };
  return publish(ctx, conn, msg.ref, [moved, released, ...activity(result.entries)]);
}

// The wire item is read before the purge, which may remove this very row.
function deleteAndPurge(ctx, conn, item) {
  items.softDelete(ctx.db, item, ctx.now());
  const deleted = items.wireItem(ctx.db, items.getItem(ctx.db, item.board_id, item.id));
  const entries = [log(ctx, conn, { kind: 'deleted', item })];
  const purged = items.purgeOldestDeleted(ctx.db, item.board_id, KEEP_DELETED);
  if (purged.length > 0) {
    entries.push(log(ctx, conn, { kind: 'purged', detail: { count: purged.length } }));
  }
  return { deleted, entries, purged };
}

function endLeases(ctx, itemId) {
  const ended = [
    ['released', ctx.holds.release(itemId)],
    ['edit_ended', ctx.edits.release(itemId)],
  ];
  return ended.filter(([, lease]) => lease).map(([type, { by }]) => ({ type, itemId, by }));
}

function remove(ctx, conn, msg) {
  const item = itemOf(ctx, conn, msg);
  if (!isLive(item)) return refuseItem(conn, 'gone', msg);
  if (!canChangeText(conn.session, item)) return refuseItem(conn, 'forbidden', msg);
  const { rev, result } = mutate(ctx, item.board_id, () => deleteAndPurge(ctx, conn, item));
  const { deleted, purged } = result;
  const event = { type: 'item_deleted', itemId: item.id, item: deleted, rev };
  if (purged.length > 0) event.purged = purged;
  const events = [event, ...endLeases(ctx, item.id)];
  return publish(ctx, conn, msg.ref, [...events, ...activity(result.entries)]);
}

function restore(ctx, conn, msg) {
  const item = itemOf(ctx, conn, msg);
  if (item === null || item.deleted_at === null) return refuseItem(conn, 'gone', msg);
  if (!canChangeText(conn.session, item)) return refuseItem(conn, 'forbidden', msg);
  const done = commit(ctx, conn, msg, () => {
    ensureRoom(ctx.db, item.board_id);
    items.restoreItem(ctx.db, item);
    const restored = items.getItem(ctx.db, item.board_id, item.id);
    return { item: restored, entries: [log(ctx, conn, { kind: 'restored', item: restored })] };
  });
  if (!done) return undefined;
  const event = {
    type: 'item_restored',
    item: items.wireItem(ctx.db, done.result.item),
    rev: done.rev,
  };
  return publish(ctx, conn, msg.ref, [event, ...activity(done.result.entries)]);
}

const itemRoutes = { create, hold, drag, release, delete: remove, restore };

module.exports = { itemRoutes };

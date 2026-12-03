'use strict';
const items = require('../items');
const { send, refuse } = require('./broadcast');
const { mutate } = require('./mutate');
const { canChangeText } = require('./permissions');
const { itemOf, isLive, refuseItem, log, activity, publish } = require('./routeKit');

function refusalFor(session, item) {
  if (!isLive(item)) return 'gone';
  if (!canChangeText(session, item)) return 'forbidden';
  return null;
}

// The item, if the sender may edit its text; otherwise refuses and returns null.
function editable(ctx, conn, msg) {
  const item = itemOf(ctx, conn, msg);
  const code = refusalFor(conn.session, item);
  if (code === null) return item;
  refuseItem(conn, code, msg);
  return null;
}

const heldByOther = (ctx, conn, itemId) => ![null, conn].includes(ctx.edits.holder(itemId));

// A repeat start by the holder renews the lease and is confirmed to the sender alone.
function editStart(ctx, conn, msg) {
  const item = editable(ctx, conn, msg);
  if (!item) return;
  const renewing = ctx.edits.holder(item.id) === conn;
  if (!ctx.edits.acquire(conn, item.id, ctx.now())) return refuseItem(conn, 'being_edited', msg);
  const event = { type: 'editing', itemId: item.id, by: conn.session.participantId };
  if (renewing) return send(conn.ws, msg.ref === undefined ? event : { ...event, ref: msg.ref });
  return publish(ctx, conn, msg.ref, [event]);
}

function editRenew(ctx, conn, msg) {
  const live = isLive(itemOf(ctx, conn, msg));
  if (!live || !ctx.edits.renew(conn, msg.itemId, ctx.now())) {
    refuseItem(conn, 'not_editing', msg);
  }
}

function editEnd(ctx, conn, msg) {
  if (!isLive(itemOf(ctx, conn, msg)) || ctx.edits.holder(msg.itemId) !== conn) return;
  const { by } = ctx.edits.release(msg.itemId);
  publish(ctx, conn, msg.ref, [{ type: 'edit_ended', itemId: msg.itemId, by }]);
}

function saveText(ctx, conn, item, text) {
  items.setText(ctx.db, item, text);
  const saved = items.getItem(ctx.db, item.board_id, item.id);
  return { item: saved, entries: [log(ctx, conn, { kind: 'edited', item: saved })] };
}

// A sender whose lease lapsed may still save while nobody else holds one.
function editSave(ctx, conn, msg) {
  const item = editable(ctx, conn, msg);
  if (!item) return;
  if (heldByOther(ctx, conn, item.id)) return refuseItem(conn, 'being_edited', msg);
  if (msg.version !== item.version) {
    const current = { version: item.version, text: item.text };
    return refuse(conn, 'stale', { ref: msg.ref, itemId: item.id, current });
  }
  const { rev, result } = mutate(ctx, item.board_id, () => saveText(ctx, conn, item, msg.text));
  const lease = ctx.edits.release(item.id);
  const events = [{ type: 'item_edited', item: items.toClient(result.item), rev }];
  if (lease) events.push({ type: 'edit_ended', itemId: item.id, by: lease.by });
  publish(ctx, conn, msg.ref, [...events, ...activity(result.entries)]);
}

const editRoutes = {
  edit_start: editStart,
  edit_renew: editRenew,
  edit_save: editSave,
  edit_end: editEnd,
};

module.exports = { editRoutes };

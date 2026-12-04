'use strict';
const items = require('../items');
const { refuse } = require('./broadcast');
const { mutate } = require('./mutate');
const { canChangeText } = require('./permissions');
const { itemOf, isLive, refuseItem, log, activity, publish, claim } = require('./routeKit');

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

function editStart(ctx, conn, msg) {
  if (!editable(ctx, conn, msg)) return;
  const event = { type: 'editing', itemId: msg.itemId, by: conn.session.participantId };
  claim(ctx, conn, msg, { kind: 'edits', event, busy: 'being_edited' });
}

// Ends conn's own edit lease on an item it may no longer edit and refuses it `forbidden`.
// False, doing nothing, when conn holds no lease on the item.
function endForbiddenEdit(ctx, conn, itemId, ref) {
  if (ctx.edits.holder(itemId) !== conn) return false;
  const { by } = ctx.edits.release(itemId);
  refuse(conn, 'forbidden', { ref, itemId });
  publish(ctx, conn, undefined, [{ type: 'edit_ended', itemId, by }]);
  return true;
}

// Ends every edit lease on the board whose holder may no longer change the item's text.
function releaseForbiddenEdits(ctx, boardId) {
  const onBoard = [...ctx.edits.records.values()].filter((r) => r.boardId === boardId);
  onBoard.forEach(({ conn, itemId }) => {
    const item = items.getItem(ctx.db, boardId, itemId);
    if (item !== null && !canChangeText(conn.session, item)) endForbiddenEdit(ctx, conn, itemId);
  });
}

function editRenew(ctx, conn, msg) {
  const item = itemOf(ctx, conn, msg);
  if (isLive(item) && refusalFor(conn.session, item) === 'forbidden') {
    if (endForbiddenEdit(ctx, conn, msg.itemId, msg.ref)) return;
  }
  if (!isLive(item) || !ctx.edits.renew(conn, msg.itemId, ctx.now())) {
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
  const events = [{ type: 'item_edited', item: items.wireItem(ctx.db, result.item), rev }];
  if (lease) events.push({ type: 'edit_ended', itemId: item.id, by: lease.by });
  publish(ctx, conn, msg.ref, [...events, ...activity(result.entries)]);
}

const editRoutes = {
  edit_start: editStart,
  edit_renew: editRenew,
  edit_save: editSave,
  edit_end: editEnd,
};

module.exports = { editRoutes, endForbiddenEdit, releaseForbiddenEdits };

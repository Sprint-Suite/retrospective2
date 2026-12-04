'use strict';
const items = require('../items');
const links = require('../links');
const { clearTidyUndo } = require('../tidy');
const { ensureRoom, announceCreated } = require('./itemRoutes');
const { mutate } = require('./mutate');
const { canChangeText } = require('./permissions');
const { Refusal, itemOf, isLive, refuseItem, log, commit, publish } = require('./routeKit');

const MAX_LINKS = 20;

function liveNote(ctx, conn, id) {
  const note = items.getItem(ctx.db, conn.session.boardId, id);
  if (!isLive(note)) throw new Refusal('gone');
  if (note.kind !== 'note') throw new Refusal('not_a_note');
  return note;
}

function createAction(ctx, conn, msg) {
  const { boardId, participantId } = conn.session;
  const done = commit(ctx, conn, msg, () => {
    ensureRoom(ctx.db, boardId);
    const note = liveNote(ctx, conn, msg.noteId);
    const undone = clearTidyUndo(ctx.db, boardId);
    const item = items.createItem(ctx.db, {
      boardId,
      kind: 'action',
      authorId: participantId,
      geometry: items.actionSlot(items.listLiveItems(ctx.db, boardId)),
      now: ctx.now(),
    });
    links.addLink(ctx.db, item, note, ctx.now());
    const detail = { from: `#${note.number}` };
    return { item, undone, entries: [log(ctx, conn, { kind: 'created', item, detail })] };
  });
  if (done) announceCreated(ctx, conn, msg, done);
}

// The live action msg.itemId, or null after refusing. `edit` also requires text rights.
function actionOf(ctx, conn, msg, { edit }) {
  const action = itemOf(ctx, conn, msg);
  const code = refusalFor(conn, action, edit);
  if (code === null) return action;
  refuseItem(conn, code, msg);
  return null;
}

function refusalFor(conn, action, edit) {
  if (!isLive(action)) return 'gone';
  if (action.kind !== 'action') return 'not_an_action';
  if (edit && !canChangeText(conn.session, action)) return 'forbidden';
  return null;
}

// Applies change() as one revision and announces the action; nothing moves, so Tidy undo stays.
function updateAction(ctx, conn, msg, change) {
  const { rev } = mutate(ctx, conn.session.boardId, change);
  const item = items.wireItem(ctx.db, itemOf(ctx, conn, msg));
  publish(ctx, conn, msg.ref, [{ type: 'item_updated', item, rev }]);
}

function link(ctx, conn, msg) {
  const action = actionOf(ctx, conn, msg, { edit: false });
  if (!action) return;
  let note;
  try {
    note = liveNote(ctx, conn, msg.noteId);
  } catch (err) {
    if (!(err instanceof Refusal)) throw err;
    return refuseItem(conn, err.code, msg);
  }
  const linked = links.linksOf(ctx.db, action.id);
  if (linked.some((l) => l.noteId === note.id)) return;
  if (linked.length >= MAX_LINKS) return refuseItem(conn, 'link_limit', msg);
  updateAction(ctx, conn, msg, () => links.addLink(ctx.db, action, note, ctx.now()));
}

function unlink(ctx, conn, msg) {
  const action = actionOf(ctx, conn, msg, { edit: true });
  if (!action) return;
  if (!links.linksOf(ctx.db, action.id).some((l) => l.noteId === msg.noteId)) return;
  updateAction(ctx, conn, msg, () => links.removeLink(ctx.db, action.id, msg.noteId));
}

function setOwner(ctx, conn, msg) {
  const action = actionOf(ctx, conn, msg, { edit: true });
  if (!action || action.owner === msg.owner) return;
  updateAction(ctx, conn, msg, () => items.setOwner(ctx.db, action, msg.owner));
}

const actionRoutes = {
  create_action: createAction,
  link,
  unlink,
  set_owner: setOwner,
};

module.exports = { actionRoutes };

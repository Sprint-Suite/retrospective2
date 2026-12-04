'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ME = 'me';
const ITEM = {
  id: 'i1',
  kind: 'note',
  number: 1,
  authorId: ME,
  text: 'orig',
  x: 10,
  y: 20,
  w: 180,
  h: 130,
  version: 0,
  deleted: false,
};
const T0 = 1000;

let mod;
test.before(async () => {
  mod = await import('../public/js/model/editor.js');
});

const opened = (draft = 'orig') => mod.typed(mod.openEditor(ITEM, 'e1'), draft);
// A dirty editor whose save (ref s1) is in flight.
const saving = (draft = 'mine') => mod.finish(opened(draft), 's1', T0).editor;
const refusal = (code, ref = 's1') => ({ type: 'refused', code, ref, itemId: 'i1' });
const savedAck = (text, ref = 's1') => ({
  type: 'item_edited',
  ref,
  item: { ...ITEM, text, version: 1 },
});

test('the copy is exact', () => {
  assert.equal(mod.STALE_MESSAGE, 'This note changed; copy your text');
  assert.equal(mod.HELD_MESSAGE, 'Someone else is editing this note; copy your text');
  assert.equal(mod.DELETED_MESSAGE, 'This note was deleted; copy your text');
  assert.equal(mod.OFFLINE_MESSAGE, 'Reconnecting… your text is kept.');
  assert.equal(mod.BUSY_MESSAGE, 'Save or cancel your current note first');
});

test('a dirty finish sends one save, is read-only until the reply, and our ack closes it', () => {
  const { editor, send } = mod.finish(opened('mine'), 's1', T0);
  assert.deepEqual(send, [
    { type: 'edit_save', itemId: 'i1', version: 0, text: 'mine', ref: 's1' },
  ]);
  assert.equal(editor.phase, 'saving');
  assert.deepEqual(editor.pending, { ref: 's1', draft: 'mine' });
  assert.equal(editor.savingSince, T0);
  assert.equal(mod.typed(editor, 'more'), editor);
  assert.deepEqual(mod.finish(editor, 's2', T0 + 1).send, []);
  assert.equal(mod.editorEvent(editor, savedAck('mine')).editor, null);
});

test('an item_edited that is not the pending save is ignored', () => {
  const editor = saving();
  for (const msg of [savedAck('mine', 's9'), { ...savedAck('mine'), ref: undefined }]) {
    assert.equal(mod.editorEvent(editor, msg).editor, editor);
  }
  assert.equal(mod.editorEvent(null, savedAck('mine')).editor, null);
});

test('stale, being_edited and gone refusals give back an editable draft with their message', () => {
  const cases = [
    ['stale', mod.STALE_MESSAGE, false],
    ['being_edited', mod.HELD_MESSAGE, false],
    ['gone', mod.DELETED_MESSAGE, true],
    ['forbidden', mod.FORBIDDEN_MESSAGE, true],
  ];
  for (const [code, notice, gone] of cases) {
    const { editor, send } = mod.editorEvent(saving(), refusal(code));
    assert.deepEqual(send, []);
    assert.equal(editor.phase, 'open');
    assert.equal(editor.draft, 'mine');
    assert.equal(editor.version, 0);
    assert.equal(editor.pending, null);
    assert.equal(editor.notice, notice);
    assert.equal(editor.gone, gone);
    assert.equal(mod.typed(editor, 'mine!').draft, 'mine!');
  }
});

test('a refusal of the lease request is matched by leaseRef', () => {
  const editor = opened('mine');
  assert.equal(
    mod.editorEvent(editor, refusal('being_edited', 'e1')).editor.notice,
    mod.HELD_MESSAGE,
  );
  assert.equal(mod.editorEvent(editor, refusal('being_edited', 'zz')).editor, editor);
});

test('editorTick drops the socket once a save has waited 10 s, keeping the draft editable', () => {
  const editor = saving();
  const early = mod.editorTick(editor, T0 + 9999);
  assert.equal(early.editor, editor);
  assert.equal(early.dropSocket, false);
  const late = mod.editorTick(editor, T0 + 10000);
  assert.equal(late.dropSocket, true);
  assert.equal(late.editor.phase, 'offline');
  assert.equal(late.editor.notice, mod.OFFLINE_MESSAGE);
  assert.equal(late.editor.draft, 'mine');
  assert.deepEqual(late.editor.pending, { ref: 's1', draft: 'mine' });
  assert.equal(mod.typed(late.editor, 'mine 2').draft, 'mine 2');
  assert.equal(mod.editorTick(opened('x'), T0 + 99999).dropSocket, false);
  assert.equal(mod.editorTick(null, T0).editor, null);
});

test('a disconnect while saving keeps the draft and the pending save', () => {
  const editor = mod.editorDisconnected(saving());
  assert.equal(editor.phase, 'offline');
  assert.equal(editor.notice, mod.OFFLINE_MESSAGE);
  assert.equal(editor.draft, 'mine');
  assert.deepEqual(editor.pending, { ref: 's1', draft: 'mine' });
  assert.equal(mod.editorDisconnected(null), null);
});

test('finish while offline sends nothing and keeps the editor', () => {
  const editor = mod.editorDisconnected(opened('mine'));
  assert.deepEqual(mod.finish(editor, 's1', T0), { editor, send: [] });
});

test('finish on a clean draft ends the lease and closes', () => {
  assert.deepEqual(mod.finish(opened(), 's1', T0), {
    editor: null,
    send: [{ type: 'edit_end', itemId: 'i1', ref: 's1' }],
  });
  assert.deepEqual(mod.finish(null, 's1', T0), { editor: null, send: [] });
});

test('item_deleted keeps the draft with the deleted message, and finish then sends nothing', () => {
  const { editor } = mod.editorEvent(saving(), { type: 'item_deleted', itemId: 'i1' });
  assert.equal(editor.gone, true);
  assert.equal(editor.phase, 'open');
  assert.equal(editor.notice, mod.DELETED_MESSAGE);
  assert.equal(editor.draft, 'mine');
  assert.deepEqual(mod.finish(editor, 's2', T0).send, []);
  const other = mod.editorEvent(editor, { type: 'item_deleted', itemId: 'i2' });
  assert.equal(other.editor, editor);
});

// Lost-ack reconciliation: the save (draft 'mine') may or may not have landed.
const offline = (draft) => mod.typed(mod.editorDisconnected(saving()), draft);
const landed = { ...ITEM, text: 'mine', version: 1 };
const startFor = (ref) => ({ type: 'edit_start', itemId: 'i1', ref });

test('(i) the save landed and nothing was typed since: closes, sends nothing', () => {
  assert.deepEqual(mod.editorWelcomed(offline('mine'), landed, 'w1'), { editor: null, send: [] });
});

test('(ii) the save landed and more was typed: adopts its version and asks for the lease', () => {
  const { editor, send } = mod.editorWelcomed(offline('mine and more'), landed, 'w1');
  assert.deepEqual(send, [startFor('w1')]);
  assert.equal(editor.version, 1);
  assert.equal(editor.opened, 'mine');
  assert.equal(editor.draft, 'mine and more');
  assert.equal(editor.phase, 'open');
  assert.equal(editor.notice, null);
  assert.equal(editor.pending, null);
  assert.equal(editor.leaseRef, 'w1');
  const next = mod.finish(editor, 's2', T0);
  assert.equal(next.send[0].version, 1);
});

test('(iii) the save landed and the text was reverted: stays open and dirty', () => {
  const { editor, send } = mod.editorWelcomed(offline('orig'), landed, 'w1');
  assert.deepEqual(send, [startFor('w1')]);
  assert.equal(editor.opened, 'mine');
  assert.equal(editor.draft, 'orig');
  assert.equal(mod.isDirty(editor), true);
});

test('(iv) the save never arrived: same version, asks for the lease, keeps the draft', () => {
  const { editor, send } = mod.editorWelcomed(offline('mine'), ITEM, 'w1');
  assert.deepEqual(send, [startFor('w1')]);
  assert.equal(editor.version, 0);
  assert.equal(editor.draft, 'mine');
  assert.equal(editor.notice, null);
});

test('(v) someone else saved meanwhile: the draft stays with the stale message', () => {
  const theirs = { ...ITEM, text: 'theirs', version: 1 };
  const { editor, send } = mod.editorWelcomed(offline('mine'), theirs, 'w1');
  assert.deepEqual(send, [startFor('w1')]);
  assert.equal(editor.notice, mod.STALE_MESSAGE);
  assert.equal(editor.version, 0);
  assert.equal(editor.draft, 'mine');
});

test('(vi) the item is gone: the draft stays with the deleted message', () => {
  const { editor, send } = mod.editorWelcomed(offline('mine'), undefined, 'w1');
  assert.deepEqual(send, []);
  assert.equal(editor.gone, true);
  assert.equal(editor.notice, mod.DELETED_MESSAGE);
  assert.equal(editor.draft, 'mine');
  assert.equal(mod.editorWelcomed(null, ITEM, 'w1').editor, null);
});

test('reopening the same note with a dirty draft keeps the draft and its version', () => {
  const editor = opened('mine');
  const out = mod.editorOpening(editor, { ...ITEM, text: 'theirs', version: 4 }, 'e2');
  assert.equal(out.action, 'keep');
  assert.equal(out.editor, editor);
  assert.deepEqual(out.send, []);
});

test('opening another note with a dirty draft is refused and keeps the draft', () => {
  const out = mod.editorOpening(opened('typed'), { ...ITEM, id: 'i2' }, 'e2');
  assert.equal(out.action, 'refuse');
  assert.equal(out.editor.itemId, 'i1');
  assert.equal(out.editor.draft, 'typed');
  assert.equal(out.editor.notice, mod.BUSY_MESSAGE);
  assert.deepEqual(out.send, []);
});

test('a clean draft, or none, opens any note at its latest version and asks for its lease', () => {
  const latest = { ...ITEM, text: 'now', version: 5 };
  const other = { ...latest, id: 'i2' };
  const none = mod.editorOpening(null, latest, 'e2');
  assert.deepEqual(none, {
    action: 'open',
    editor: mod.openEditor(latest, 'e2'),
    send: [startFor('e2')],
  });
  const switched = mod.editorOpening(opened(), other, 'e2');
  assert.deepEqual(switched.send, [
    { type: 'edit_end', itemId: 'i1' },
    { ...startFor('e2'), itemId: 'i2' },
  ]);
  const offlineClean = mod.editorDisconnected(opened());
  assert.equal(mod.editorOpening(offlineClean, other, 'e2').send.length, 1);
});

test('discard ends a held lease, and sends nothing for a gone or offline editor', () => {
  assert.deepEqual(mod.discard(opened('mine')), {
    editor: null,
    send: [{ type: 'edit_end', itemId: 'i1' }],
  });
  const gone = mod.editorEvent(opened('mine'), { type: 'item_deleted', itemId: 'i1' }).editor;
  assert.deepEqual(mod.discard(gone), { editor: null, send: [] });
  assert.deepEqual(mod.discard(mod.editorDisconnected(opened('mine'))).send, []);
});

test('editorKey: Ctrl+Enter and Esc finish, never mid-composition', () => {
  const key = (event) =>
    mod.editorKey({ ctrlKey: false, isComposing: false, keyCode: 0, ...event });
  assert.equal(key({ key: 'Enter', ctrlKey: true }), 'finish');
  assert.equal(key({ key: 'Escape' }), 'finish');
  assert.equal(key({ key: 'Enter' }), null);
  assert.equal(key({ key: 'a' }), null);
  for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
    for (const event of [{ key: 'Enter' }, { key: 'Enter', ctrlKey: true }, { key: 'Escape' }]) {
      assert.equal(key({ ...event, ...ime }), null);
    }
  }
});

// The lease request w1 is refused while the save s2 is in flight: the save's reply decides.
function heldWhileSaving() {
  const back = mod.editorWelcomed(offline('mine and more'), ITEM, 'w1').editor;
  const saved = mod.finish(back, 's2', T0).editor;
  const held = mod.editorEvent(saved, refusal('being_edited', 'w1')).editor;
  assert.equal(held.notice, mod.HELD_MESSAGE);
  assert.equal(held.phase, 'saving');
  assert.deepEqual(held.pending, { ref: 's2', draft: 'mine and more' });
  assert.equal(held.savingSince, T0);
  assert.equal(mod.typed(held, 'x'), held);
  assert.deepEqual(mod.finish(held, 's3', T0 + 1).send, []);
  return held;
}

test('a lease refusal during a save then that save landing closes the editor', () => {
  assert.equal(mod.editorEvent(heldWhileSaving(), savedAck('mine and more', 's2')).editor, null);
});

test('a lease refusal during a save then that save refused stale keeps the draft', () => {
  const { editor } = mod.editorEvent(heldWhileSaving(), refusal('stale', 's2'));
  assert.equal(editor.phase, 'open');
  assert.equal(editor.notice, mod.STALE_MESSAGE);
  assert.equal(editor.draft, 'mine and more');
  assert.equal(editor.pending, null);
});

test('Discard is offered except while a save is in flight', () => {
  assert.equal(mod.canDiscard(opened('mine')), true);
  assert.equal(mod.canDiscard(saving()), false);
  assert.equal(mod.canDiscard(mod.editorDisconnected(saving())), true);
});

test('canCreate is false for a dirty draft', () => {
  assert.equal(mod.canCreate(null), true);
  assert.equal(mod.canCreate(opened('orig')), true);
  assert.equal(mod.canCreate(opened('changed')), false);
});

// A save in flight, the link lost, then the draft typed back to the original text.
const revertedOffline = () => offline('orig');

test('unsaved: a dirty draft or a pending save, never a clean or closed editor', () => {
  assert.equal(mod.unsaved(null), false);
  assert.equal(mod.unsaved(opened('orig')), false);
  assert.equal(mod.unsaved(opened('changed')), true);
  assert.equal(mod.unsaved(saving()), true);
  assert.equal(mod.unsaved(revertedOffline()), true);
});

test('a pending save reverted offline blocks create', () => {
  assert.equal(mod.canCreate(revertedOffline()), false);
  const out = mod.afterOwnCreate(revertedOffline(), { ...ITEM, id: 'n1' }, 'c1');
  assert.equal(out.openNew, false);
});

test('a pending save reverted offline is never replaced by opening a note', () => {
  const editor = revertedOffline();
  const same = mod.editorOpening(editor, { ...ITEM, version: 1, text: 'mine' }, 'e2');
  assert.equal(same.action, 'keep');
  assert.equal(same.editor, editor);
  const other = mod.editorOpening(editor, { ...ITEM, id: 'i2' }, 'e2');
  assert.equal(other.action, 'refuse');
  assert.deepEqual(other.send, []);
  assert.deepEqual(other.editor.pending, { ref: 's1', draft: 'mine' });
});

test('a clean editor whose note changed meanwhile reopens at the new text, no notice', () => {
  const clean = mod.editorDisconnected(opened());
  const theirs = { ...ITEM, text: 'theirs', version: 3 };
  const { editor, send } = mod.editorWelcomed(clean, theirs, 'w1');
  assert.deepEqual(send, [startFor('w1')]);
  assert.deepEqual(editor, mod.openEditor(theirs, 'w1'));
});

test('afterOwnCreate with no or a clean editor opens the new note and sends nothing', () => {
  const fresh = { ...ITEM, id: 'n1' };
  for (const editor of [null, opened('orig')]) {
    const out = mod.afterOwnCreate(editor, fresh, 'c1');
    assert.deepEqual(out, { editor, send: [], openNew: true });
  }
});

test('acceptance (a): a create finishing under a dirty draft hands the lease back and re-asks for the draft', () => {
  const fresh = { ...ITEM, id: 'n1' };
  const out = mod.afterOwnCreate(opened('mine'), fresh, 'c1');
  assert.equal(out.openNew, false);
  assert.deepEqual(out.send, [
    { type: 'edit_end', itemId: 'n1' },
    { type: 'edit_start', itemId: 'i1', ref: 'c1' },
  ]);
  assert.equal(out.editor.draft, 'mine');
  const held = mod.editorEvent(out.editor, refusal('being_edited', 'c1')).editor;
  assert.equal(held.draft, 'mine');
  assert.equal(held.notice, mod.HELD_MESSAGE);
});

test('the create message for a click at the board top-left passes the server schema', async () => {
  const { sessionMessageSchema } = require('../schemas/ws');
  const view = await import('../public/js/model/view.js');
  const geometry = view.clampToBoard({ x: -90, y: -65, w: 180, h: 130 });
  assert.ok(geometry.y >= view.HEADER_H);
  const msg = mod.createMessage(geometry, 'b1');
  assert.deepEqual(msg, { type: 'create', kind: 'note', ref: 'b1', ...geometry });
  assert.equal(sessionMessageSchema.safeParse(msg).success, true);
  const action = mod.createMessage(geometry, 'b2', 'action');
  assert.equal(action.kind, 'action');
  assert.equal(sessionMessageSchema.safeParse(action).success, true);
});

test('a forbidden refusal without a ref ends an edit on its item, Save disabled', () => {
  const editor = opened('mine');
  const msg = { type: 'refused', code: 'forbidden', itemId: 'i1' };
  const next = mod.editorEvent(editor, msg).editor;
  assert.equal(mod.FORBIDDEN_MESSAGE, 'You can no longer edit this note; copy your text');
  assert.equal(next.notice, mod.FORBIDDEN_MESSAGE);
  assert.equal(next.gone, true);
  assert.equal(next.draft, 'mine');
  assert.deepEqual(mod.finish(next, 's2', T0).send, []);
  assert.equal(mod.editorEvent(editor, { ...msg, itemId: 'i9' }).editor, editor);
});

test('losing the right to edit reopens with the forbidden notice; keeping it changes nothing', () => {
  const editor = opened('mine');
  const lost = mod.editorRoleChanged(editor, false).editor;
  assert.equal(lost.notice, mod.FORBIDDEN_MESSAGE);
  assert.equal(lost.gone, true);
  assert.equal(mod.editorRoleChanged(editor, true).editor, editor);
  assert.equal(mod.editorRoleChanged(lost, false).editor, lost);
  assert.equal(mod.editorRoleChanged(null, false).editor, null);
});

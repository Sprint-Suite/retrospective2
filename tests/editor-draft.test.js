'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sessionMessageSchema } = require('../schemas/ws');

const GEO = { x: 813, y: 72, w: 180, h: 130 };
const T0 = 1000;

let mod;
test.before(async () => {
  mod = await import('../public/js/model/editor.js');
});

const draft = (text = '') => mod.typed(mod.openDraft({ kind: 'note', geometry: GEO }), text);
const saving = (text = 'hello') => mod.finish(draft(text), 'c1', T0).editor;
const CREATE = { type: 'create', kind: 'note', ...GEO, text: 'hello', ref: 'c1' };

test('openDraft makes an empty open draft with no item', () => {
  assert.deepEqual(mod.openDraft({ kind: 'note', geometry: GEO }), {
    itemId: null,
    draft: '',
    opened: '',
    phase: 'open',
    create: { kind: 'note', geometry: GEO },
    ambiguous: false,
    pending: null,
    notice: null,
    savingSince: null,
    gone: false,
  });
});

test('isDraft tells a draft from a note editor and from null', () => {
  assert.equal(mod.isDraft(draft()), true);
  assert.equal(mod.isDraft(mod.openEditor({ id: 'i', version: 0, text: '' }, 'e')), false);
  assert.equal(mod.isDraft(null), false);
});

test('finish on a blank draft closes it and sends nothing', () => {
  assert.deepEqual(mod.finish(draft('  \n '), 'c1', T0), { editor: null, send: [] });
});

test('finish with text sends create and goes saving', () => {
  const r = mod.finish(draft('hello'), 'c1', T0);
  assert.deepEqual(r.send, [CREATE]);
  assert.equal(sessionMessageSchema.safeParse(CREATE).success, true);
  assert.equal(r.editor.phase, 'saving');
  assert.deepEqual(r.editor.pending, { ref: 'c1', draft: 'hello' });
  assert.equal(r.editor.savingSince, T0);
});

test('finish on an ambiguous draft sends nothing', () => {
  const d = { ...draft('hello'), ambiguous: true };
  assert.deepEqual(mod.finish(d, 'c1', T0), { editor: d, send: [] });
});

test('finish while saving or offline sends nothing', () => {
  const s = saving();
  assert.deepEqual(mod.finish(s, 'c2', T0), { editor: s, send: [] });
  const o = mod.editorDisconnected(draft('hello'));
  assert.deepEqual(mod.finish(o, 'c2', T0), { editor: o, send: [] });
});

test('saveDraft sends create and clears ambiguous', () => {
  const d = { ...draft('hello'), ambiguous: true, notice: mod.AMBIGUOUS_MESSAGE };
  const r = mod.saveDraft(d, 'c1', T0);
  assert.deepEqual(r.send, [CREATE]);
  assert.equal(r.editor.ambiguous, false);
  assert.equal(r.editor.phase, 'saving');
  assert.equal(r.editor.notice, null);
});

test('saveDraft on a blank draft closes it', () => {
  assert.deepEqual(mod.saveDraft(draft(' '), 'c1', T0), { editor: null, send: [] });
});

test('cancelDraft discards even typed text and sends nothing', () => {
  assert.deepEqual(mod.cancelDraft(draft('hello')), { editor: null, send: [] });
});

test('item_created with the pending ref closes the draft', () => {
  const r = mod.editorEvent(saving(), { type: 'item_created', ref: 'c1', item: { id: 'n' } });
  assert.deepEqual(r, { editor: null, send: [] });
});

test('item_created with another ref changes nothing', () => {
  const s = saving();
  const r = mod.editorEvent(s, { type: 'item_created', ref: 'zz', item: { id: 'n' } });
  assert.equal(r.editor, s);
});

test('a board_full refusal reopens the draft with the full message', () => {
  const r = mod.editorEvent(saving(), { type: 'refused', code: 'board_full', ref: 'c1' });
  assert.equal(r.editor.phase, 'open');
  assert.equal(r.editor.draft, 'hello');
  assert.equal(r.editor.pending, null);
  assert.equal(r.editor.notice, mod.FULL_MESSAGE);
});

test('any other refusal reopens with the create-failed message', () => {
  const r = mod.editorEvent(saving(), { type: 'refused', code: 'forbidden', ref: 'c1' });
  assert.equal(r.editor.notice, mod.CREATE_FAILED_MESSAGE);
  assert.equal(r.editor.draft, 'hello');
});

test('a refusal for another ref is ignored', () => {
  const s = saving();
  assert.equal(mod.editorEvent(s, { type: 'refused', code: 'board_full', ref: 'zz' }).editor, s);
});

test('disconnect with no create pending goes offline, not ambiguous', () => {
  const e = mod.editorDisconnected(draft('hello'));
  assert.equal(e.phase, 'offline');
  assert.equal(e.ambiguous, false);
  assert.equal(e.draft, 'hello');
});

test('disconnect with a create pending is ambiguous', () => {
  const e = mod.editorDisconnected(saving());
  assert.equal(e.phase, 'offline');
  assert.equal(e.ambiguous, true);
  assert.deepEqual(e.pending, { ref: 'c1', draft: 'hello' });
});

test('welcome reopens an offline draft, sending nothing and not needing an item', () => {
  const r = mod.editorWelcomed(mod.editorDisconnected(draft('hello')), undefined, 'e2');
  assert.deepEqual(r.send, []);
  assert.equal(r.editor.phase, 'open');
  assert.equal(r.editor.notice, null);
  assert.equal(r.editor.draft, 'hello');
});

test('welcome after an ambiguous disconnect keeps the warning', () => {
  const r = mod.editorWelcomed(mod.editorDisconnected(saving()), undefined, 'e2');
  assert.deepEqual(r.send, []);
  assert.equal(r.editor.phase, 'open');
  assert.equal(r.editor.pending, null);
  assert.equal(r.editor.ambiguous, true);
  assert.equal(r.editor.notice, mod.AMBIGUOUS_MESSAGE);
});

test('the save timeout drops the socket for a draft save', () => {
  const r = mod.editorTick(saving(), T0 + 10000);
  assert.equal(r.dropSocket, true);
  assert.equal(r.editor.phase, 'offline');
  assert.equal(r.editor.ambiguous, true);
});

test('unsaved is true only for a draft with text or a pending create', () => {
  assert.equal(mod.unsaved(draft()), false);
  assert.equal(mod.unsaved(draft('a')), true);
  assert.equal(mod.unsaved(saving()), true);
});

test('opening a note over a typed draft is refused as busy', () => {
  const item = { id: 'i1', version: 0, text: 'x' };
  const r = mod.editorOpening(draft('hello'), item, 'e9');
  assert.equal(r.action, 'refuse');
  assert.equal(r.editor.notice, mod.BUSY_MESSAGE);
  assert.equal(r.editor.draft, 'hello');
  assert.deepEqual(r.send, []);
});

test('opening a note over a clean draft replaces it without edit_end', () => {
  const item = { id: 'i1', version: 0, text: 'x' };
  const r = mod.editorOpening(draft(), item, 'e9');
  assert.equal(r.action, 'open');
  assert.deepEqual(r.send, [{ type: 'edit_start', itemId: 'i1', ref: 'e9' }]);
});

test('discard and role change on a draft send nothing', () => {
  assert.deepEqual(mod.discard(draft('hello')).send, []);
  assert.equal(mod.editorRoleChanged(draft('hello'), false).editor.gone, false);
});

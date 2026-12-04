'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ME = 'me';
const ITEM = {
  id: 'i1',
  kind: 'note',
  number: 1,
  authorId: ME,
  text: '',
  x: 10,
  y: 20,
  w: 180,
  h: 130,
  version: 0,
  deleted: false,
};

let mod;
test.before(async () => {
  mod = await import('../public/js/model/editor.js');
});

test('a stale save keeps the draft and shows the conflict message', () => {
  const editor = { ...mod.openEditor(ITEM, 'e1'), draft: 'my words', ref: 's1' };
  const stale = {
    type: 'refused',
    code: 'stale',
    ref: 's1',
    itemId: 'i1',
    current: { version: 3, text: 'theirs' },
  };
  const after = mod.editorEvent(editor, stale);
  assert.equal(after.draft, 'my words');
  assert.equal(after.version, 0);
  assert.equal(after.notice, 'This note changed; copy your text');
});

test('our own save closes the editor; other refusals show their code', () => {
  const editor = mod.openEditor(ITEM, 'e1');
  const saved = { type: 'item_edited', item: { ...ITEM, version: 1 }, ref: 'e1' };
  assert.equal(mod.editorEvent(editor, saved), null);
  const refused = { type: 'refused', code: 'being_edited', ref: 'e1', itemId: 'i1' };
  assert.equal(mod.editorEvent(editor, refused).notice, 'Refused: being_edited');
  const theirs = { type: 'item_edited', item: { ...ITEM, version: 1 } };
  assert.equal(mod.editorEvent(editor, theirs), editor);
  assert.equal(mod.editorEvent(null, saved), null);
});

test('reopening the same note with a dirty draft keeps the draft and its original version', () => {
  const editor = { ...mod.openEditor(ITEM, 'e1'), draft: 'mine' };
  const changed = { ...ITEM, text: 'theirs', version: 4 };
  const out = mod.editorOpening(editor, 'mine', changed, 'e2');
  assert.equal(out.action, 'keep');
  assert.deepEqual([out.editor.draft, out.editor.version, out.editor.ref], ['mine', 0, 'e2']);
});

test('opening another note with a dirty draft is refused and keeps the draft', () => {
  const editor = mod.openEditor(ITEM, 'e1');
  const out = mod.editorOpening(editor, 'typed', { ...ITEM, id: 'i2' }, 'e2');
  assert.equal(out.action, 'refuse');
  assert.equal(out.editor.itemId, 'i1');
  assert.equal(out.editor.notice, mod.BUSY_MESSAGE);
  assert.equal(mod.BUSY_MESSAGE, 'Save or cancel your current note first');
});

test('a clean draft, or none, opens any note at its latest version', () => {
  const latest = { ...ITEM, text: 'now', version: 5 };
  const clean = mod.openEditor(ITEM, 'e1');
  for (const [editor, text] of [
    [null, 'leftover'],
    [clean, ''],
  ]) {
    for (const item of [latest, { ...latest, id: 'i2' }]) {
      const out = mod.editorOpening(editor, text, item, 'e2');
      assert.equal(out.action, 'open');
      assert.deepEqual(out.editor, mod.openEditor(item, 'e2'));
    }
  }
});

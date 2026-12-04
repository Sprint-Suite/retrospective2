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
const WELCOME = {
  type: 'welcome',
  participantId: ME,
  board: { id: 'b', name: 'B' },
  team: [],
  revision: 3,
  items: [],
  deleted: [],
  activity: [],
  holds: [],
  edits: [],
};

let mod;
let gestureMod;
test.before(async () => {
  mod = await import('../public/js/board-state.js');
  gestureMod = await import('../public/js/debug-gesture.js');
});

const withItem = () => mod.initialState({ ...WELCOME, items: [ITEM] });
const entry = (id) => ({ type: 'activity', entry: { id, kind: 'moved' } });

test('item_created adds the item with empty text', () => {
  const state = mod.applyEvent(mod.initialState(WELCOME), {
    type: 'item_created',
    item: ITEM,
    rev: 4,
  });
  assert.equal(state.items.i1.text, '');
  assert.equal(state.revision, 4);
});

test('dragging changes only the display position, and released settles it', () => {
  const dragged = mod.applyEvent(withItem(), {
    type: 'dragging',
    itemId: 'i1',
    x: 500,
    y: 60,
    w: 180,
    h: 130,
  });
  assert.equal(dragged.items.i1.x, 10);
  assert.equal(mod.displayGeometry(dragged, 'i1').x, 500);
  const settled = mod.applyEvent(dragged, { type: 'released', itemId: 'i1', by: 'p2' });
  assert.equal(settled.drags.i1, undefined);
  assert.equal(mod.displayGeometry(settled, 'i1').x, 10);
});

test('item_moved and item_deleted clear a drag', () => {
  const drag = { type: 'dragging', itemId: 'i1', x: 500, y: 60, w: 180, h: 130 };
  const dragged = mod.applyEvent(withItem(), drag);
  const moved = mod.applyEvent(dragged, { type: 'item_moved', item: { ...ITEM, x: 450 } });
  assert.equal(moved.drags.i1, undefined);
  assert.equal(mod.displayGeometry(moved, 'i1').x, 450);
  const deleted = mod.applyEvent(dragged, {
    type: 'item_deleted',
    itemId: 'i1',
    item: { ...ITEM, deleted: true, deletedAt: 1 },
  });
  assert.equal(deleted.drags.i1, undefined);
});

test('held, released, editing and edit_ended track leases by participant', () => {
  let state = mod.applyEvent(withItem(), { type: 'held', itemId: 'i1', by: 'p2' });
  state = mod.applyEvent(state, { type: 'editing', itemId: 'i1', by: 'p3' });
  assert.deepEqual([state.holds.i1, state.edits.i1], ['p2', 'p3']);
  state = mod.applyEvent(state, { type: 'released', itemId: 'i1', by: 'p2' });
  state = mod.applyEvent(state, { type: 'edit_ended', itemId: 'i1', by: 'p3' });
  assert.deepEqual([state.holds.i1, state.edits.i1], [undefined, undefined]);
});

test('welcome snapshots of holds and edits are keyed by item', () => {
  const state = mod.initialState({
    ...WELCOME,
    holds: [{ itemId: 'i1', by: 'p2' }],
    edits: [{ itemId: 'i9', by: 'p3' }],
  });
  assert.deepEqual([state.holds.i1, state.edits.i9, state.me], ['p2', 'p3', ME]);
});

test('item_edited replaces the item and team replaces the team', () => {
  let state = mod.applyEvent(withItem(), {
    type: 'item_edited',
    item: { ...ITEM, text: 'Hi', version: 1 },
  });
  state = mod.applyEvent(state, { type: 'team', team: [{ id: ME }] });
  assert.equal(state.items.i1.text, 'Hi');
  assert.deepEqual(state.team, [{ id: ME }]);
});

test('an unknown event leaves the state unchanged', () => {
  const state = withItem();
  assert.equal(mod.applyEvent(state, { type: 'nonsense' }), state);
});

test('2001 activity events keep the newest 2000', () => {
  let state = mod.initialState(WELCOME);
  for (let i = 1; i <= 2001; i += 1) state = mod.applyEvent(state, entry(i));
  assert.equal(state.activity.length, 2000);
  assert.equal(state.activity[0].id, 2);
  assert.equal(state.activity[1999].id, 2001);
});

test('clampGeometry keeps a note inside the schema bounds', () => {
  assert.deepEqual(mod.clampGeometry({ x: -40, y: -5, w: 180, h: 130 }), {
    x: 0,
    y: 0,
    w: 180,
    h: 130,
  });
  assert.deepEqual(mod.clampGeometry({ x: 1590.4, y: 30000, w: 999, h: 10 }), {
    x: 1060,
    y: 23935,
    w: 540,
    h: 65,
  });
  assert.equal(mod.columnOf({ x: 450, w: 180 }), 'stop');
});

// Gesture logic of the debug view.
const held = { type: 'held', itemId: 'i1', by: ME, ref: 'g1' };
const point = { x: 50, y: 50 };

function begin() {
  return gestureMod.startGesture(ITEM, 'g1', point);
}

test('pointer-down sends hold and moves nothing until held arrives', () => {
  const { gesture, send } = begin();
  assert.deepEqual(send, [{ type: 'hold', itemId: 'i1', ref: 'g1' }]);
  const moved = gestureMod.moveGesture(gesture, { x: 300, y: 50 }, ITEM, 1000);
  assert.deepEqual(moved.send, []);
  assert.equal(moved.gesture.preview, null);
});

for (const cancelled of [false, true]) {
  test(`held after ${cancelled ? 'pointercancel' : 'pointer-up'} releases at persisted geometry`, () => {
    const ended = gestureMod.endGesture(begin().gesture, ITEM, cancelled);
    assert.deepEqual(ended.send, []);
    const late = gestureMod.gestureEvent(ended.gesture, held, ITEM);
    assert.equal(late.gesture, null);
    assert.deepEqual(late.send, [
      { type: 'release', itemId: 'i1', ref: 'g1', x: 10, y: 20, w: 180, h: 130 },
    ]);
  });
}

test('once held, moves send throttled clamped drags and pointer-up releases there', () => {
  const active = gestureMod.gestureEvent(begin().gesture, held, ITEM).gesture;
  const first = gestureMod.moveGesture(active, { x: 2000, y: 100 }, ITEM, 1000);
  assert.deepEqual(first.send, [{ type: 'drag', itemId: 'i1', x: 1420, y: 70, w: 180, h: 130 }]);
  const soon = gestureMod.moveGesture(first.gesture, { x: 500, y: 100 }, ITEM, 1020);
  assert.deepEqual(soon.send, []);
  assert.equal(soon.gesture.preview.x, 460);
  const up = gestureMod.endGesture(soon.gesture, ITEM, false);
  assert.deepEqual(up.send, [
    { type: 'release', itemId: 'i1', ref: 'g1', x: 460, y: 70, w: 180, h: 130 },
  ]);
  const done = gestureMod.gestureEvent(up.gesture, { type: 'released', itemId: 'i1' }, ITEM);
  assert.equal(done.gesture, null);
});

test('pointercancel while held releases at the persisted geometry', () => {
  const active = gestureMod.gestureEvent(begin().gesture, held, ITEM).gesture;
  const moved = gestureMod.moveGesture(active, { x: 500, y: 100 }, ITEM, 1000).gesture;
  const cancel = gestureMod.endGesture(moved, ITEM, true);
  assert.deepEqual(cancel.send[0], {
    type: 'release',
    itemId: 'i1',
    ref: 'g1',
    x: 10,
    y: 20,
    w: 180,
    h: 130,
  });
});

test('a held refusal, or our hold released before pointer-up, snaps the note back', () => {
  const refused = { type: 'refused', code: 'held', itemId: 'i1', ref: 'g1' };
  assert.equal(gestureMod.gestureEvent(begin().gesture, refused, ITEM).gesture, null);
  const active = gestureMod.gestureEvent(begin().gesture, held, ITEM).gesture;
  const lapsed = { type: 'released', itemId: 'i1', by: ME };
  assert.equal(gestureMod.gestureEvent(active, lapsed, ITEM).gesture, null);
});

test('events about other items, or a pending gesture, leave the gesture alone', () => {
  const { gesture } = begin();
  const other = gestureMod.gestureEvent(gesture, { ...held, itemId: 'i2' }, ITEM);
  assert.equal(other.gesture, gesture);
  assert.equal(gestureMod.gestureEvent(null, held, ITEM).gesture, null);
  const unrelated = gestureMod.gestureEvent(gesture, { type: 'released', itemId: 'i1' }, ITEM);
  assert.equal(unrelated.gesture, gesture);
});

test('a note deleted mid-gesture ends it without sending', () => {
  const active = gestureMod.gestureEvent(begin().gesture, held, ITEM).gesture;
  const out = gestureMod.gestureEvent(active, { type: 'item_deleted', itemId: 'i1' }, undefined);
  assert.deepEqual([out.gesture, out.send], [null, []]);
  assert.deepEqual(gestureMod.endGesture(active, undefined, false), { gesture: null, send: [] });
});

// Editor logic of the debug view.
test('a stale save keeps the draft and shows the conflict message', () => {
  const editor = { ...gestureMod.openEditor(ITEM, 'e1'), draft: 'my words', ref: 's1' };
  const stale = {
    type: 'refused',
    code: 'stale',
    ref: 's1',
    itemId: 'i1',
    current: { version: 3, text: 'theirs' },
  };
  const after = gestureMod.editorEvent(editor, stale);
  assert.equal(after.draft, 'my words');
  assert.equal(after.version, 0);
  assert.equal(after.notice, 'This note changed; copy your text');
});

test('our own save closes the editor; other refusals show their code', () => {
  const editor = gestureMod.openEditor(ITEM, 'e1');
  const saved = { type: 'item_edited', item: { ...ITEM, version: 1 }, ref: 'e1' };
  assert.equal(gestureMod.editorEvent(editor, saved), null);
  const refused = { type: 'refused', code: 'being_edited', ref: 'e1', itemId: 'i1' };
  assert.equal(gestureMod.editorEvent(editor, refused).notice, 'Refused: being_edited');
  const theirs = { type: 'item_edited', item: { ...ITEM, version: 1 } };
  assert.equal(gestureMod.editorEvent(editor, theirs), editor);
  assert.equal(gestureMod.editorEvent(null, saved), null);
});

test('reopening the same note with a dirty draft keeps the draft and its original version', () => {
  const editor = { ...gestureMod.openEditor(ITEM, 'e1'), draft: 'mine' };
  const changed = { ...ITEM, text: 'theirs', version: 4 };
  const out = gestureMod.editorOpening(editor, 'mine', changed, 'e2');
  assert.equal(out.action, 'keep');
  assert.deepEqual([out.editor.draft, out.editor.version, out.editor.ref], ['mine', 0, 'e2']);
});

test('opening another note with a dirty draft is refused and keeps the draft', () => {
  const editor = gestureMod.openEditor(ITEM, 'e1');
  const out = gestureMod.editorOpening(editor, 'typed', { ...ITEM, id: 'i2' }, 'e2');
  assert.equal(out.action, 'refuse');
  assert.equal(out.editor.itemId, 'i1');
  assert.equal(out.editor.notice, gestureMod.BUSY_MESSAGE);
  assert.equal(gestureMod.BUSY_MESSAGE, 'Save or cancel your current note first');
});

test('a clean draft, or none, opens any note at its latest version', () => {
  const latest = { ...ITEM, text: 'now', version: 5 };
  const clean = gestureMod.openEditor(ITEM, 'e1');
  for (const [editor, text] of [
    [null, 'leftover'],
    [clean, ''],
  ]) {
    for (const item of [latest, { ...latest, id: 'i2' }]) {
      const out = gestureMod.editorOpening(editor, text, item, 'e2');
      assert.equal(out.action, 'open');
      assert.deepEqual(out.editor, gestureMod.openEditor(item, 'e2'));
    }
  }
});

const DELETED = (id, deletedAt, extra = {}) => ({
  ...ITEM,
  id,
  deleted: true,
  deletedAt,
  ...extra,
});

test('item_deleted moves the item into deleted and item_restored takes it out', () => {
  const gone = mod.applyEvent(withItem(), {
    type: 'item_deleted',
    itemId: 'i1',
    item: DELETED('i1', 50),
    rev: 5,
  });
  assert.equal(gone.items.i1, undefined);
  assert.equal(gone.deleted.i1.deletedAt, 50);
  const back = mod.applyEvent(gone, { type: 'item_restored', item: ITEM });
  assert.equal(back.deleted.i1, undefined);
  assert.equal(back.items.i1.id, 'i1');
});

test('initialState fills deleted from the welcome', () => {
  const state = mod.initialState({ ...WELCOME, deleted: [DELETED('d1', 5)] });
  assert.equal(state.deleted.d1.deletedAt, 5);
});

test('purged ids vanish from deleted', () => {
  const start = mod.initialState({ ...WELCOME, deleted: [DELETED('d1', 5), DELETED('d2', 6)] });
  const state = mod.applyEvent(start, {
    type: 'item_deleted',
    itemId: 'i1',
    item: DELETED('i1', 9),
    purged: ['d1'],
    rev: 6,
  });
  assert.deepEqual(Object.keys(state.deleted).sort(), ['d2', 'i1']);
});

test('restorable lists newest deletion first, ties by id, as the server does', () => {
  const state = mod.initialState({
    ...WELCOME,
    deleted: [DELETED('b', 5), DELETED('a', 5, { kind: 'action' }), DELETED('c', 9)],
  });
  assert.deepEqual(
    mod.restorable(state).map((i) => i.id),
    ['c', 'a', 'b'],
  );
});

test('canChangeText is true for the author and a facilitator, false for others', () => {
  const team = [
    { id: ME, isFacilitator: false },
    { id: 'fac', isFacilitator: true },
  ];
  const as = (me) => ({ ...mod.initialState(WELCOME), me, team });
  const theirs = { ...ITEM, authorId: 'other' };
  assert.equal(mod.canChangeText(as(ME), ITEM), true);
  assert.equal(mod.canChangeText(as('fac'), theirs), true);
  assert.equal(mod.canChangeText(as(ME), theirs), false);
});

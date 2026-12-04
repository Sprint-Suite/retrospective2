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
  board: { id: 'b', name: 'B', serverNow: 0 },
  team: [],
  revision: 3,
  items: [],
  deleted: [],
  activity: [],
  holds: [],
  edits: [],
};

let mod;
test.before(async () => {
  mod = await import('../public/js/board-state.js');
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

test('canMutate is true from a welcome until a disconnect, and events keep it off', () => {
  const live = withItem();
  assert.equal(mod.canMutate(live), true);
  const offline = mod.disconnected(live);
  assert.equal(mod.canMutate(offline), false);
  assert.equal(mod.canMutate(mod.applyEvent(offline, entry(1))), false);
  assert.equal(mod.canMutate(mod.initialState(WELCOME)), true);
  assert.equal(mod.canMutate(null), false);
});

const TIMER = { state: 'idle', durationMs: 300000, endsAt: null, remainingMs: null };
const BOARD = { id: 'b', name: 'B', locked: false, tidyUndo: false, timer: TIMER };

test('initialState keeps the board with the clock offset at receipt', () => {
  const welcome = { ...WELCOME, board: { ...BOARD, serverNow: 5000 } };
  const state = mod.initialState(welcome, 3000);
  assert.equal(state.board.clockOffset, 2000);
  assert.equal(state.board.name, 'B');
});

test('a board event replaces the board and recomputes the offset', () => {
  const state = mod.initialState({ ...WELCOME, board: { ...BOARD, serverNow: 0 } }, 0);
  const next = mod.applyEvent(state, {
    type: 'board',
    board: { ...BOARD, locked: true, serverNow: Date.now() + 90_000 },
  });
  assert.equal(next.board.locked, true);
  assert.ok(Math.abs(next.board.clockOffset - 90_000) < 1000);
});

test('items_moved puts every item and takes the revision', () => {
  const two = mod.initialState({ ...WELCOME, items: [ITEM, { ...ITEM, id: 'i2' }] });
  const next = mod.applyEvent(two, {
    type: 'items_moved',
    items: [
      { ...ITEM, x: 13 },
      { ...ITEM, id: 'i2', x: 207 },
    ],
    rev: 9,
  });
  assert.equal(next.items.i1.x, 13);
  assert.equal(next.items.i2.x, 207);
  assert.equal(next.revision, 9);
});

test('item_updated puts the item', () => {
  const next = mod.applyEvent(withItem(), {
    type: 'item_updated',
    item: { ...ITEM, owner: 'Alex' },
    rev: 6,
  });
  assert.equal(next.items.i1.owner, 'Alex');
  assert.equal(next.revision, 6);
});

test('isFacilitator follows my row in the team', () => {
  const as = (isFac) => ({
    ...mod.initialState(WELCOME),
    team: [{ id: ME, isFacilitator: isFac }],
  });
  assert.equal(mod.isFacilitator(as(true)), true);
  assert.equal(mod.isFacilitator(as(false)), false);
  assert.equal(mod.isFacilitator(null), false);
});

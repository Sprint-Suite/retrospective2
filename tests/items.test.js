'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../lib/db');
const boards = require('../lib/boards');
const items = require('../lib/items');
const links = require('../lib/links');
const { GEOMETRY, columnOf } = require('../lib/geometry');

const NOW = 1_800_000_000_000;
const GEO = { x: 10, y: 20, ...GEOMETRY.standard };

function setup() {
  const db = openDb(':memory:');
  const { id: boardId } = boards.createBoard(db, {
    name: 'B',
    teamHash: 't',
    facilitatorHash: 'f',
    now: NOW,
  });
  const { id: authorId } = boards.addParticipant(db, {
    boardId,
    tokenHash: `tok-${boardId}`,
    name: 'P',
    isFacilitator: false,
    now: NOW,
  });
  const make = (kind = 'note', now = NOW) =>
    items.createItem(db, { boardId, kind, authorId, geometry: GEO, now });
  return { db, boardId, authorId, make };
}

test('numbering is per kind', () => {
  const { make } = setup();
  assert.deepEqual([make('note').number, make('note').number, make('action').number], [1, 2, 1]);
});

test('numbers survive a purge and are never reused', () => {
  const { db, boardId, make } = setup();
  const [a, b] = [make(), make(), make()];
  items.softDelete(db, a, NOW + 1);
  items.softDelete(db, b, NOW + 2);
  assert.equal(items.purgeOldestDeleted(db, boardId, 0).length, 2);
  assert.equal(make().number, 4);
});

test('createItem sets ever_had_item and returns a 22-char id and defaults', () => {
  const { db, boardId, make } = setup();
  assert.equal(boards.getBoard(db, boardId).ever_had_item, 0);
  const item = make();
  assert.equal(boards.getBoard(db, boardId).ever_had_item, 1);
  assert.match(item.id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(item.text, '');
  assert.equal(item.version, 1);
  assert.equal(item.deleted_at, null);
});

test('createItem stores the given text in the same insert', () => {
  const { db, boardId, authorId } = setup();
  const item = items.createItem(db, {
    boardId,
    kind: 'note',
    authorId,
    geometry: GEO,
    now: NOW,
    text: 'hi',
  });
  assert.deepEqual([item.text, item.version], ['hi', 1]);
});

test('getItem is scoped to the board and includes deleted items', () => {
  const { db, boardId, make } = setup();
  const item = make();
  assert.equal(items.getItem(db, 'other-board', item.id), null);
  items.softDelete(db, item, NOW + 1);
  assert.equal(items.getItem(db, boardId, item.id).deleted_at, NOW + 1);
});

test('listLiveItems and countLive exclude deleted and keep creation order', () => {
  const { db, boardId, make } = setup();
  const [a, b, c] = [make(), make(), make()];
  items.softDelete(db, b, NOW + 1);
  assert.deepEqual(
    items.listLiveItems(db, boardId).map((i) => i.id),
    [a.id, c.id],
  );
  assert.equal(items.countLive(db, boardId), 2);
});

test('setText, softDelete and restoreItem bump version; setGeometry does not', () => {
  const { db, boardId, make } = setup();
  const item = make();
  items.setGeometry(db, item, { x: 50, y: 60, w: 200, h: 100 });
  let row = items.getItem(db, boardId, item.id);
  assert.deepEqual([row.x, row.y, row.w, row.h, row.version], [50, 60, 200, 100, 1]);
  items.setText(db, item, 'hello');
  items.softDelete(db, item, NOW + 5);
  row = items.getItem(db, boardId, item.id);
  assert.deepEqual([row.text, row.version, row.deleted_at], ['hello', 3, NOW + 5]);
  items.restoreItem(db, item);
  row = items.getItem(db, boardId, item.id);
  assert.deepEqual([row.version, row.deleted_at], [4, null]);
});

test('writes for another board change nothing', () => {
  const { db, boardId, make } = setup();
  const item = make();
  items.setText(db, { ...item, board_id: 'other' }, 'nope');
  assert.equal(items.getItem(db, boardId, item.id).text, '');
});

test('purgeOldestDeleted removes the oldest by deleted_at beyond keep', () => {
  const { db, boardId, make } = setup();
  const all = Array.from({ length: 502 }, () => make());
  all.forEach((item, i) => items.softDelete(db, item, NOW + 1000 - i));
  assert.deepEqual(items.purgeOldestDeleted(db, boardId, 500), [all[501].id, all[500].id]);
  assert.equal(items.getItem(db, boardId, all[501].id), null);
  assert.equal(items.getItem(db, boardId, all[500].id), null);
  assert.notEqual(items.getItem(db, boardId, all[499].id), null);
  assert.deepEqual(items.purgeOldestDeleted(db, boardId, 500), []);
});

test('wireItem exposes only the wire fields, with an empty owner and no links', () => {
  const { db, boardId, authorId, make } = setup();
  const item = make();
  items.softDelete(db, item, NOW + 1);
  const wire = items.wireItem(db, items.getItem(db, boardId, item.id));
  assert.deepEqual(wire, {
    id: item.id,
    kind: 'note',
    number: 1,
    authorId,
    text: '',
    owner: '',
    x: 10,
    y: 20,
    w: 180,
    h: 130,
    version: 2,
    deleted: true,
    deletedAt: NOW + 1,
    links: [],
  });
});

test('wireItems carries an action its links and its owner', () => {
  const { db, boardId, make } = setup();
  const action = make('action');
  const note = make('note');
  links.addLink(db, action, note, NOW);
  db.prepare('UPDATE items SET owner = ? WHERE id = ?').run('Sam', action.id);
  const rows = [note, action].map((i) => items.getItem(db, boardId, i.id));
  const [wireNote, wireAction] = items.wireItems(db, boardId, rows);
  assert.deepEqual(wireNote.links, []);
  assert.equal(wireAction.owner, 'Sam');
  assert.deepEqual(wireAction.links, [{ noteId: note.id, number: 1 }]);
});

test('listDeletedItems orders newest deletion first, then id', () => {
  const { db, boardId, make } = setup();
  const [a, b, c] = [make(), make(), make()];
  items.softDelete(db, a, NOW + 5);
  items.softDelete(db, b, NOW + 9);
  items.softDelete(db, c, NOW + 5);
  const ids = items.listDeletedItems(db, boardId).map((i) => i.id);
  assert.deepEqual(ids, [b.id, ...[a.id, c.id].sort()]);
});

test('columnOf uses the item centre', () => {
  assert.equal(columnOf({ x: 390, w: 180 }), 'stop');
  assert.equal(columnOf({ x: 0, w: 180 }), 'keep');
  assert.equal(columnOf({ x: 1420, w: 180 }), 'actions');
});

test('actionSlot takes the first free Tidy slot in the Actions column', () => {
  const { make, db, boardId } = setup();
  assert.deepEqual(items.actionSlot([]), { x: 1213, y: 72, w: 180, h: 130 });
  const taken = make('action');
  const at = (x, y) => ({ ...taken, x, y, w: 180, h: 130 });
  assert.deepEqual(items.actionSlot([at(1213, 72)]), { x: 1407, y: 72, w: 180, h: 130 });
  assert.deepEqual(items.actionSlot([at(1213, 72), at(1407, 72)]), {
    x: 1213,
    y: 218,
    w: 180,
    h: 130,
  });
  // A note anywhere overlapping the slot blocks it too.
  assert.deepEqual(items.actionSlot([at(1100, 100)]), { x: 1407, y: 72, w: 180, h: 130 });
  assert.equal(items.listLiveItems(db, boardId).length, 1);
});

test('actionSlot falls back below the lowest Actions item, clamped to the board', () => {
  const full = [];
  for (let y = 0; y < GEOMETRY.maxHeight; y += 100) full.push({ x: 1200, y, w: 540, h: 100 });
  const slot = items.actionSlot(full);
  assert.equal(slot.x, 1213);
  assert.equal(slot.y, GEOMETRY.maxHeight - 130);
});

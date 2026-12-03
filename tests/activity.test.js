'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../lib/db');
const boards = require('../lib/boards');
const items = require('../lib/items');
const activity = require('../lib/activity');
const { GEOMETRY } = require('../lib/geometry');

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
  const actor = boards.addParticipant(db, {
    boardId,
    tokenHash: `tok-${boardId}`,
    name: 'Pat',
    isFacilitator: false,
    now: NOW,
  });
  const log = (fields) =>
    activity.logActivity(db, { boardId, actorId: actor.id, now: NOW, ...fields });
  const make = (kind) =>
    items.createItem(db, { boardId, kind, authorId: actor.id, geometry: GEO, now: NOW });
  return { db, boardId, actor, log, make };
}

test('item refs are #n for notes and An for actions', () => {
  const { log, make } = setup();
  make('note');
  make('note');
  const note = make('note');
  const action = make('action');
  assert.equal(log({ kind: 'created', item: note }).ref, '#3');
  assert.equal(log({ kind: 'created', item: action }).ref, 'A1');
  assert.equal(log({ kind: 'joined' }).ref, null);
});

test('the log keeps the newest 2000 rows per board', () => {
  const { db, boardId, log } = setup();
  for (let i = 0; i < 2001; i += 1) log({ kind: 'joined', detail: { i } });
  const rows = activity.listActivity(db, boardId);
  assert.equal(rows.length, 2000);
  assert.equal(rows[0].detail.i, 1);
  assert.equal(rows[1999].detail.i, 2000);
});

test('pruning one board leaves another board alone', () => {
  const { db, boardId, log } = setup();
  const other = boards.createBoard(db, {
    name: 'O',
    teamHash: 't',
    facilitatorHash: 'f',
    now: NOW,
  });
  const p = boards.addParticipant(db, {
    boardId: other.id,
    tokenHash: 'other',
    name: 'Q',
    isFacilitator: false,
    now: NOW,
  });
  activity.logActivity(db, { boardId: other.id, actorId: p.id, kind: 'joined', now: NOW });
  for (let i = 0; i < 2001; i += 1) log({ kind: 'joined' });
  assert.equal(activity.listActivity(db, other.id).length, 1);
  assert.equal(activity.listActivity(db, boardId).length, 2000);
});

test('listActivity carries actor name and colour, oldest first', () => {
  const { db, boardId, actor, log, make } = setup();
  const note = make('note');
  log({ kind: 'created', item: note });
  log({ kind: 'moved', item: note, detail: { from: 'keep', to: 'stop' } });
  const [first, second] = activity.listActivity(db, boardId);
  assert.deepEqual(first.actor, { id: actor.id, name: 'Pat', colour: actor.colour });
  assert.equal(first.itemId, note.id);
  assert.equal(first.kind, 'created');
  assert.equal(first.detail, null);
  assert.equal(first.at, NOW);
  assert.deepEqual(second.detail, { from: 'keep', to: 'stop' });
  assert.ok(second.id > first.id);
});

test('actors who were removed still appear', () => {
  const { db, boardId, actor, log } = setup();
  log({ kind: 'joined' });
  db.prepare('UPDATE participants SET removed = 1 WHERE id = ?').run(actor.id);
  assert.equal(activity.listActivity(db, boardId)[0].actor.name, 'Pat');
});

test('no stored entry carries a text key', () => {
  const { db, boardId, log, make } = setup();
  const note = make('note');
  for (const kind of activity.ACTIVITY_KINDS) log({ kind, item: note, detail: { count: 1 } });
  const raw = db.prepare('SELECT detail FROM activity WHERE board_id = ?').all(boardId);
  assert.equal(raw.length, activity.ACTIVITY_KINDS.length);
  for (const { detail } of raw) assert.equal('text' in JSON.parse(detail), false);
});

test('logActivity nests inside a caller transaction and rolls back with it', () => {
  const { db, boardId, log } = setup();
  assert.throws(() =>
    db.transaction(() => {
      log({ kind: 'joined' });
      throw new Error('boom');
    })(),
  );
  assert.equal(activity.listActivity(db, boardId).length, 0);
});

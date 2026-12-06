'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { listActivity } = require('../lib/activity');
const { listLiveItems } = require('../lib/items');
const {
  startServer,
  makeBoard,
  joinBoard,
  nextOfType,
  collectUntil,
  seedItems,
  sync,
} = require('./helpers/wsHarness');

let env;
test.beforeEach(async () => {
  env = await startServer();
});
test.afterEach(() => env.stop());

const geometries = (board) =>
  listLiveItems(env.db, board.id).map(({ id, x, y, w, h }) => ({ id, x, y, w, h }));
const kinds = (board) => listActivity(env.db, board.id).map((e) => e.kind);

async function room({ notes = 3 } = {}) {
  const board = makeBoard(env.db, env.clock);
  const f = await joinBoard(env, board, { as: 'facilitator', name: 'Fay' });
  const m = await joinBoard(env, board, { name: 'Mo' });
  const seeded = seedItems(env, board, notes);
  seeded.forEach((item, i) =>
    env.db.prepare('UPDATE items SET x = ?, y = ? WHERE id = ?').run(30 + i * 7, 500 - i, item.id),
  );
  return { board, f, m, seeded };
}

async function tidied(f, m) {
  f.send({ type: 'tidy', ref: 't1' });
  const moved = await nextOfType(f, 'items_moved');
  await nextOfType(m, 'items_moved');
  return moved;
}

test('a member cannot tidy', async () => {
  const { m, board } = await room();
  const before = geometries(board);
  m.send({ type: 'tidy', ref: 't1' });
  assert.deepEqual(await nextOfType(m, 'refused'), {
    type: 'refused',
    code: 'forbidden',
    ref: 't1',
  });
  assert.deepEqual(geometries(board), before);
});

test('tidy while a note is held is refused busy with the hold count', async () => {
  const { f, m, seeded } = await room();
  m.send({ type: 'hold', itemId: seeded[0].id });
  await nextOfType(m, 'held');
  f.send({ type: 'tidy', ref: 't1' });
  assert.deepEqual(await nextOfType(f, 'refused'), {
    type: 'refused',
    code: 'busy',
    ref: 't1',
    count: 1,
  });
});

test('tidy broadcasts items_moved, then the board with undo, then tidied', async () => {
  const { board, f, m, seeded } = await room();
  f.send({ type: 'tidy', ref: 't1' });
  const seen = await collectUntil(m, 'activity');
  assert.deepEqual(
    seen.map((e) => e.type),
    ['items_moved', 'board', 'activity'],
  );
  assert.equal(seen[0].items.length, 3);
  assert.equal(seen[1].board.tidyUndo, true);
  assert.equal(seen[2].entry.kind, 'tidied');
  const mine = await nextOfType(f, 'items_moved');
  assert.equal(mine.ref, 't1');
  assert.equal(geometries(board)[0].id, seeded[0].id);
  assert.deepEqual(geometries(board)[1], { id: seeded[1].id, x: 207, y: 72, w: 180, h: 130 });
});

test('tidy with nothing to change is refused nothing and creates no undo', async () => {
  const { board, f, m } = await room();
  await tidied(f, m);
  f.send({ type: 'untidy' });
  await nextOfType(f, 'activity');
  await nextOfType(f, 'activity');
  f.send({ type: 'tidy', ref: 't2' });
  await nextOfType(f, 'items_moved');
  await nextOfType(f, 'activity');
  f.send({ type: 'tidy', ref: 't3' });
  const refused = await nextOfType(f, 'refused');
  assert.deepEqual(refused, { type: 'refused', code: 'nothing', ref: 't3' });
  assert.equal(kinds(board).filter((k) => k === 'tidied').length, 2);
});

test('untidy restores every geometry exactly and logs untidied', async () => {
  const { board, f, m } = await room();
  const before = geometries(board);
  await tidied(f, m);
  await nextOfType(m, 'activity');
  f.send({ type: 'untidy', ref: 'u1' });
  const mine = await nextOfType(f, 'items_moved');
  assert.equal(mine.ref, 'u1');
  const seen = await collectUntil(m, 'activity');
  assert.equal(seen.find((e) => e.type === 'board').board.tidyUndo, false);
  assert.deepEqual(geometries(board), before);
  assert.equal(kinds(board).at(-1), 'untidied');
});

test('untidy by a member is forbidden and with nothing to undo is no_undo', async () => {
  const { f, m } = await room();
  m.send({ type: 'untidy' });
  assert.equal((await nextOfType(m, 'refused')).code, 'forbidden');
  f.send({ type: 'untidy', ref: 'u1' });
  assert.equal((await nextOfType(f, 'refused')).code, 'no_undo');
});

test('a hold by anyone after tidy clears undo; a refused hold does not', async () => {
  const { f, m, seeded } = await room();
  await tidied(f, m);
  await nextOfType(f, 'board');
  m.send({ type: 'hold', itemId: seeded[0].id });
  const board = await nextOfType(f, 'board');
  assert.equal(board.board.tidyUndo, false);
  f.send({ type: 'untidy' });
  assert.equal((await nextOfType(f, 'refused')).code, 'no_undo');
});

test('a refused hold leaves undo available', async () => {
  const { board, m, seeded } = await room();
  const mid = await joinBoard(env, board, { name: 'Mia' });
  m.send({ type: 'hold', itemId: seeded[0].id });
  await nextOfType(m, 'held');
  await nextOfType(mid, 'held');
  env.db.prepare('UPDATE boards SET tidy_undo = ? WHERE id = ?').run('[]', board.id);
  mid.send({ type: 'hold', itemId: seeded[0].id, ref: 'h' });
  await nextOfType(mid, 'refused');
  assert.equal(
    env.db.prepare('SELECT tidy_undo FROM boards WHERE id = ?').get(board.id).tidy_undo,
    '[]',
  );
});

test('create, delete and restore each clear undo and broadcast the board', async () => {
  const { f, m, seeded } = await room();
  const act = [
    { type: 'create', kind: 'note', x: 10, y: 10, w: 180, h: 130 },
    { type: 'create', kind: 'note', x: 10, y: 10, w: 180, h: 130, text: 'typed' },
    { type: 'delete', itemId: seeded[0].id },
    { type: 'restore', itemId: seeded[0].id },
  ];
  for (const message of act) {
    await tidied(f, m);
    await nextOfType(f, 'board');
    f.send(message);
    assert.equal((await nextOfType(f, 'board')).board.tidyUndo, false, message.type);
    f.send({ type: 'untidy' });
    assert.equal((await nextOfType(f, 'refused')).code, 'no_undo');
    // restore needs the note deleted first; reset geometry so tidy has work again
    env.db.prepare('UPDATE items SET x = x + 5 WHERE deleted_at IS NULL').run();
  }
});

test('a text edit after tidy leaves undo available', async () => {
  const { board, f, m, seeded } = await room();
  await tidied(f, m);
  f.send({ type: 'edit_start', itemId: seeded[0].id });
  await nextOfType(f, 'editing');
  f.send({ type: 'edit_save', itemId: seeded[0].id, version: 1, text: 'hi' });
  await nextOfType(f, 'item_edited').catch(() => null);
  assert.notEqual(
    env.db.prepare('SELECT tidy_undo FROM boards WHERE id = ?').get(board.id).tidy_undo,
    null,
  );
});

test('two facilitators undoing back to back: one succeeds, one gets no_undo', async () => {
  const { board, f, m } = await room();
  const g = await joinBoard(env, board, { as: 'facilitator', name: 'Gus' });
  await tidied(f, m);
  f.send({ type: 'untidy' });
  g.send({ type: 'untidy' });
  const [a, b] = await Promise.all([
    nextOfType(f, 'refused').catch(() => null),
    nextOfType(g, 'refused').catch(() => null),
  ]);
  assert.equal([a, b].filter((r) => r?.code === 'no_undo').length, 1);
});

test('the harness sync leaves a tidy undoable', async () => {
  const { board, f, m } = await room();
  await tidied(f, m);
  await Promise.all([sync(f), sync(m)]);
  const { tidy_undo: undo } = env.db
    .prepare('SELECT tidy_undo FROM boards WHERE id = ?')
    .get(board.id);
  assert.notEqual(undo, null);
});

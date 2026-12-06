'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { listActivity } = require('../lib/activity');
const { getItem, wireItem } = require('../lib/items');
const { addLink } = require('../lib/links');
const {
  startServer,
  makeBoard,
  joinBoard,
  nextOfType,
  collectUntil,
  seedItems,
} = require('./helpers/wsHarness');

const GEO = { x: 10, y: 10, w: 180, h: 130 };

let env;
test.beforeEach(async () => {
  env = await startServer();
});
test.afterEach(() => env.stop());

const rowsOf = (board) =>
  listActivity(env.db, board.id)
    .filter((e) => e.kind !== 'joined')
    .map(({ kind, ref, detail }) => ({ kind, ref, detail }));
const revisionOf = (board) =>
  env.db.prepare('SELECT revision FROM boards WHERE id = ?').get(board.id).revision;
const types = (messages) => messages.map((m) => m.type);

async function room() {
  const board = makeBoard(env.db, env.clock);
  const a = await joinBoard(env, board, { name: 'Ann' });
  const b = await joinBoard(env, board, { name: 'Ben' });
  return { board, a, b };
}

// A creates a note and both A and B have consumed every event it caused.
async function created(a, b) {
  a.send({ type: 'create', kind: 'note', ...GEO });
  const { item } = await nextOfType(a, 'item_created');
  await nextOfType(a, 'activity');
  await nextOfType(b, 'item_created');
  await nextOfType(b, 'activity');
  return item;
}

async function heldBy(client, others, itemId) {
  client.send({ type: 'hold', itemId });
  for (const c of [client, ...others]) await nextOfType(c, 'held');
}

test('create broadcasts the item, then its edit lease, then the created row', async () => {
  const { board, a, b } = await room();
  a.send({ type: 'create', kind: 'note', ...GEO, ref: 'c1' });
  const mine = await nextOfType(a, 'item_created');
  const seen = await collectUntil(b, 'activity');
  assert.deepEqual(types(seen), ['item_created', 'editing', 'activity']);
  const [event, editing, { entry }] = seen;
  assert.equal(mine.ref, 'c1');
  assert.equal('ref' in event, false);
  assert.equal(event.rev, revisionOf(board));
  assert.equal(mine.rev, event.rev);
  assert.deepEqual(event.item, {
    id: event.item.id,
    kind: 'note',
    number: 1,
    authorId: a.id,
    text: '',
    owner: '',
    ...GEO,
    version: 1,
    deleted: false,
    deletedAt: null,
    links: [],
  });
  assert.deepEqual(editing, { type: 'editing', itemId: event.item.id, by: a.id });
  assert.deepEqual([entry.kind, entry.ref, entry.detail], ['created', '#1', null]);
  assert.deepEqual(rowsOf(board), [{ kind: 'created', ref: '#1', detail: null }]);
});

test('create without text is unchanged: item_created then editing by the creator', async () => {
  const { a } = await room();
  a.send({ type: 'create', kind: 'note', ...GEO });
  await nextOfType(a, 'item_created');
  const seen = await collectUntil(a, 'activity');
  assert.deepEqual(types(seen), ['editing', 'activity']);
  assert.equal(seen[0].by, a.id);
});

const notesCreated = () =>
  env.db
    .prepare("SELECT COALESCE(SUM(value), 0) AS n FROM counters WHERE name = 'notes_created'")
    .get().n;

test('create with text writes the text in one commit and holds no lease', async () => {
  const { board, a, b } = await room();
  const f = await joinBoard(env, board, { as: 'facilitator', name: 'Fay' });
  a.send({ type: 'create', kind: 'note', ...GEO, text: 'hello', ref: 't1' });
  assert.equal((await nextOfType(a, 'item_created')).ref, 't1');
  assert.deepEqual(types(await collectUntil(a, 'activity')), ['activity']);
  const { item } = await nextOfType(b, 'item_created');
  assert.deepEqual(types(await collectUntil(b, 'activity')), ['activity']);
  assert.equal(item.text, 'hello');
  assert.equal(item.version, 1);
  assert.equal(notesCreated(), 1);
  assert.equal(listActivity(env.db, board.id).filter((e) => e.kind === 'created').length, 1);
  await collectUntil(f, 'activity');
  f.send({ type: 'edit_save', itemId: item.id, version: item.version, text: 'by Fay', ref: 'f1' });
  assert.equal((await nextOfType(f, 'item_edited')).item.text, 'by Fay');
});

test('create with text on a full board is refused and changes nothing', async () => {
  const { board, a } = await room();
  seedItems(env, board, 300);
  const counter = () =>
    env.db.prepare('SELECT next_note_no AS n FROM boards WHERE id = ?').get(board.id).n;
  const before = counter();
  a.send({ type: 'create', kind: 'note', ...GEO, text: 'hello', ref: 'c3' });
  assert.equal((await nextOfType(a, 'refused')).code, 'board_full');
  assert.equal(counter(), before);
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM items').get().n, 300);
});

test('create with text works for an admitted member on a locked board', async () => {
  const { board, a, b } = await room();
  const f = await joinBoard(env, board, { as: 'facilitator', name: 'Fay' });
  f.send({ type: 'lock', ref: 'l1' });
  await nextOfType(f, 'activity');
  await nextOfType(b, 'activity');
  b.send({ type: 'create', kind: 'note', ...GEO, text: 'late' });
  assert.equal((await nextOfType(a, 'item_created')).item.text, 'late');
});

test('the 301st live item is refused board_full and changes nothing', async () => {
  const { board, a } = await room();
  seedItems(env, board, 300);
  const before = revisionOf(board);
  a.send({ type: 'create', kind: 'action', ...GEO, ref: 'c2' });
  assert.deepEqual(await nextOfType(a, 'refused'), {
    type: 'refused',
    code: 'board_full',
    ref: 'c2',
  });
  assert.equal(revisionOf(board), before);
  assert.deepEqual(rowsOf(board), []);
});

test('only the author or a facilitator may delete; delete ends the leases on it', async () => {
  const { board, a, b } = await room();
  const f = await joinBoard(env, board, { as: 'facilitator', name: 'Fay' });
  const item = await created(a, b);
  await heldBy(a, [b], item.id);
  b.send({ type: 'delete', itemId: item.id, ref: 'd1' });
  assert.deepEqual(await nextOfType(b, 'refused'), {
    type: 'refused',
    code: 'forbidden',
    ref: 'd1',
    itemId: item.id,
  });
  f.send({ type: 'delete', itemId: item.id, ref: 'd2' });
  const seen = await collectUntil(b, 'activity');
  assert.deepEqual(types(seen), ['item_deleted', 'released', 'edit_ended', 'activity']);
  assert.deepEqual(seen.slice(0, 3), [
    {
      type: 'item_deleted',
      itemId: item.id,
      item: { ...wireItem(env.db, getItem(env.db, board.id, item.id)), deleted: true },
      rev: revisionOf(board),
    },
    { type: 'released', itemId: item.id, by: a.id },
    { type: 'edit_ended', itemId: item.id, by: a.id },
  ]);
  assert.equal((await nextOfType(f, 'item_deleted')).ref, 'd2');
  assert.deepEqual(rowsOf(board).at(-1), { kind: 'deleted', ref: '#1', detail: null });
  a.send({ type: 'delete', itemId: item.id });
  assert.equal((await nextOfType(a, 'refused')).code, 'gone');
});

test('restore keeps the number, bumps the version and logs restored', async () => {
  const { board, a, b } = await room();
  const item = await created(a, b);
  a.send({ type: 'restore', itemId: item.id });
  assert.equal((await nextOfType(a, 'refused')).code, 'gone');
  a.send({ type: 'delete', itemId: item.id });
  await collectUntil(b, 'activity');
  const deleted = getItem(env.db, board.id, item.id);
  b.send({ type: 'restore', itemId: item.id });
  assert.equal((await nextOfType(b, 'refused')).code, 'forbidden');
  a.send({ type: 'restore', itemId: item.id, ref: 'r1' });
  const seen = await collectUntil(b, 'activity');
  assert.deepEqual(types(seen), ['item_restored', 'activity']);
  const [{ item: restored, rev }, { entry }] = seen;
  assert.equal(rev, revisionOf(board));
  assert.equal(restored.number, item.number);
  assert.equal(restored.version, deleted.version + 1);
  assert.equal(restored.deleted, false);
  assert.equal((await nextOfType(a, 'item_restored')).ref, 'r1');
  assert.deepEqual([entry.kind, entry.ref], ['restored', '#1']);
});

test('restore at 300 live items is refused board_full', async () => {
  const { board, a, b } = await room();
  const item = await created(a, b);
  a.send({ type: 'delete', itemId: item.id });
  await nextOfType(a, 'item_deleted');
  seedItems(env, board, 300);
  const before = revisionOf(board);
  a.send({ type: 'restore', itemId: item.id });
  assert.deepEqual(await nextOfType(a, 'refused'), {
    type: 'refused',
    code: 'board_full',
    itemId: item.id,
  });
  assert.equal(revisionOf(board), before);
  assert.notEqual(getItem(env.db, board.id, item.id).deleted_at, null);
});

test('a delete beyond 500 soft-deleted items purges the oldest and logs purged', async () => {
  const { board, a, b } = await room();
  const [oldest] = seedItems(env, board, 500, { deleted: true });
  const item = await created(a, b);
  a.send({ type: 'delete', itemId: item.id });
  const seen = await collectUntil(b, 'item_deleted');
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].purged, [oldest.id]);
  assert.equal(seen[0].item.id, item.id);
  assert.equal(seen[0].item.deleted, true);
  assert.equal(seen[0].item.deletedAt, env.clock.t);
  const rows = [(await nextOfType(b, 'activity')).entry, (await nextOfType(b, 'activity')).entry];
  assert.deepEqual(
    rows.map((e) => [e.kind, e.ref, e.detail, e.actor.id]),
    [
      ['deleted', '#501', null, a.id],
      ['purged', null, { count: 1 }, a.id],
    ],
  );
  assert.equal(getItem(env.db, board.id, oldest.id), null);
  const { n } = env.db
    .prepare('SELECT COUNT(*) AS n FROM items WHERE board_id = ? AND deleted_at IS NOT NULL')
    .get(board.id);
  assert.equal(n, 500);
});

test('a delete whose own item falls in the purge tail is still broadcast', async () => {
  const { board, a, b } = await room();
  seedItems(env, board, 500, { deleted: true });
  const item = await created(a, b);
  env.clock.t -= 60000;
  a.send({ type: 'delete', itemId: item.id });
  const event = await nextOfType(b, 'item_deleted');
  assert.equal(event.item.id, item.id);
  assert.equal(event.item.deleted, true);
  assert.deepEqual(event.purged, [item.id]);
  assert.equal(getItem(env.db, board.id, item.id), null);
});

test('a delete with nothing to purge carries the item and no purged list', async () => {
  const { a, b } = await room();
  const item = await created(a, b);
  a.send({ type: 'delete', itemId: item.id });
  const event = await nextOfType(b, 'item_deleted');
  assert.equal(event.item.id, item.id);
  assert.equal('purged' in event, false);
});

test('item_moved of a linked action carries its links', async () => {
  const { board, a, b } = await room();
  a.send({ type: 'create', kind: 'action', ...GEO });
  const { item } = await nextOfType(a, 'item_created');
  await nextOfType(b, 'item_created');
  const [note] = seedItems(env, board, 1);
  addLink(env.db, getItem(env.db, board.id, item.id), note, env.clock.t);
  await heldBy(a, [b], item.id);
  a.send({ type: 'release', itemId: item.id, ...GEO, x: 20 });
  const moved = await nextOfType(b, 'item_moved');
  assert.deepEqual(moved.item.links, [{ noteId: note.id, number: note.number }]);
});

test('release logs moved across columns, resized on size change, nothing in-column', async () => {
  const { board, a, b } = await room();
  const item = await created(a, b);
  const releaseAt = async (geometry) => {
    await heldBy(a, [b], item.id);
    a.send({ type: 'release', itemId: item.id, ...geometry });
    return collectUntil(b, 'released');
  };
  const inColumn = await releaseAt({ ...GEO, x: 20 });
  assert.deepEqual(types(inColumn), ['item_moved', 'released']);
  assert.deepEqual(rowsOf(board), [{ kind: 'created', ref: '#1', detail: null }]);
  await releaseAt({ ...GEO, x: 410 });
  assert.equal((await nextOfType(b, 'activity')).entry.kind, 'moved');
  await releaseAt({ ...GEO, x: 410, w: 200 });
  assert.equal((await nextOfType(b, 'activity')).entry.kind, 'resized');
  assert.deepEqual(rowsOf(board).slice(1), [
    { kind: 'moved', ref: '#1', detail: { from: 'keep', to: 'stop' } },
    { kind: 'resized', ref: '#1', detail: null },
  ]);
  assert.equal(getItem(env.db, board.id, item.id).w, 200);
});

test('a release at the same geometry leaves the revision and activity unchanged', async () => {
  const { board, a, b } = await room();
  const item = await created(a, b);
  await heldBy(a, [b], item.id);
  const before = { revision: revisionOf(board), rows: rowsOf(board) };
  a.send({ type: 'release', itemId: item.id, ...GEO });
  assert.deepEqual(types(await collectUntil(b, 'released')), ['released']);
  assert.deepEqual({ revision: revisionOf(board), rows: rowsOf(board) }, before);
});

test('a release whose activity write fails leaves the item and revision untouched', async () => {
  const { board, a, b } = await room();
  const [item] = seedItems(env, board, 1);
  await heldBy(a, [b], item.id);
  const before = revisionOf(board);
  env.db.exec('DROP TABLE activity');
  a.send({ type: 'release', itemId: item.id, ...GEO, x: 410 });
  assert.equal(await a.closed, 1011);
  const seen = await collectUntil(b, 'released');
  assert.equal(types(seen).includes('item_moved'), false);
  assert.equal(getItem(env.db, board.id, item.id).x, GEO.x);
  assert.equal(revisionOf(board), before);
});

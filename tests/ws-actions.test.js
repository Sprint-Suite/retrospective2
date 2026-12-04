'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { listActivity } = require('../lib/activity');
const { getItem } = require('../lib/items');
const { addLink, countLinks } = require('../lib/links');
const { startServer, makeBoard, joinBoard, nextOfType, seedItems } = require('./helpers/wsHarness');

let env;
test.beforeEach(async () => {
  env = await startServer();
});
test.afterEach(() => env.stop());

async function room() {
  const board = makeBoard(env.db, env.clock);
  const a = await joinBoard(env, board, { name: 'Ann' });
  const b = await joinBoard(env, board, { name: 'Bo' });
  const [note] = seedItems(env, board, 1);
  return { board, a, b, note };
}

async function makeAction(client, noteId) {
  client.send({ type: 'create_action', noteId, ref: 'c1' });
  const { item } = await nextOfType(client, 'item_created');
  await nextOfType(client, 'activity');
  return item;
}

const refusal = async (client, msg, code) => {
  client.send({ ...msg, ref: 'r1' });
  const got = await nextOfType(client, 'refused');
  assert.equal(got.code, code);
  assert.equal(got.ref, 'r1');
};

test('create_action from a note places an action, links it and grants the edit', async () => {
  const { board, a, note } = await room();
  a.send({ type: 'create_action', noteId: note.id, ref: 'c1' });
  const created = await nextOfType(a, 'item_created');
  const editing = await a.next();
  const { entry } = await a.next();
  assert.equal(entry.kind, 'created');
  assert.equal(created.ref, 'c1');
  assert.equal(created.item.kind, 'action');
  assert.equal(created.item.number, 1);
  assert.deepEqual(
    [created.item.x, created.item.y, created.item.w, created.item.h],
    [1213, 72, 180, 130],
  );
  assert.deepEqual(created.item.links, [{ noteId: note.id, number: note.number }]);
  assert.deepEqual(editing, { type: 'editing', itemId: created.item.id, by: a.id });
  assert.equal(entry.kind, 'created');
  assert.equal(entry.ref, 'A1');
  assert.deepEqual(entry.detail, { from: `#${note.number}` });
  assert.equal(listActivity(env.db, board.id).at(-1).detail.from, `#${note.number}`);
});

test('create_action clears the tidy undo and sends a board event', async () => {
  const { board, a, b, note } = await room();
  env.db.prepare("UPDATE boards SET tidy_undo = '[]' WHERE id = ?").run(board.id);
  a.send({ type: 'create_action', noteId: note.id });
  const { board: sent } = await nextOfType(b, 'board');
  assert.equal(sent.tidyUndo, false);
});

test('create_action refuses a missing note, an action source and a full board', async () => {
  const { board, a, note } = await room();
  await refusal(a, { type: 'create_action', noteId: 'x'.repeat(22) }, 'gone');
  const action = await makeAction(a, note.id);
  await refusal(a, { type: 'create_action', noteId: action.id }, 'not_a_note');
  seedItems(env, board, 298);
  await refusal(a, { type: 'create_action', noteId: note.id }, 'board_full');
  assert.equal(countLinks(env.db, action.id), 1);
  const n = env.db.prepare('SELECT COUNT(*) AS n FROM links').get().n;
  assert.equal(n, 1);
});

test('a member who is not the author can link', async () => {
  const { a, b, note } = await room();
  const action = await makeAction(a, note.id);
  const [other] = seedItems(env, { id: note.board_id, creatorId: note.author_id }, 1);
  b.send({ type: 'link', itemId: action.id, noteId: other.id, ref: 'l1' });
  const got = await nextOfType(b, 'item_updated');
  assert.equal(got.ref, 'l1');
  assert.equal(got.item.links.length, 2);
  assert.ok(Number.isInteger(got.rev));
  assert.equal((await nextOfType(a, 'item_updated')).ref, undefined);
});

test('an existing link is a silent no-op', async () => {
  const { a, note } = await room();
  const action = await makeAction(a, note.id);
  const rev = env.db.prepare('SELECT revision FROM boards WHERE id = ?').get(note.board_id);
  a.send({ type: 'link', itemId: action.id, noteId: note.id });
  a.send({ type: 'set_owner', itemId: action.id, owner: '', ref: 'o' });
  a.send({ type: 'hold', itemId: action.id, ref: 'h' });
  assert.equal((await nextOfType(a, 'held')).ref, 'h');
  assert.deepEqual(
    env.db.prepare('SELECT revision FROM boards WHERE id = ?').get(note.board_id),
    rev,
  );
});

test('link refusals: gone, not_an_action, not_a_note, link_limit', async () => {
  const { board, a, note } = await room();
  const action = await makeAction(a, note.id);
  const other = makeBoard(env.db, env.clock);
  const [foreign] = seedItems(env, other, 1);
  const act2 = env.db.prepare("SELECT id FROM items WHERE kind = 'action' LIMIT 1").get();
  await refusal(a, { type: 'link', itemId: foreign.id, noteId: note.id }, 'gone');
  await refusal(a, { type: 'link', itemId: note.id, noteId: note.id }, 'not_an_action');
  await refusal(a, { type: 'link', itemId: action.id, noteId: foreign.id }, 'gone');
  await refusal(a, { type: 'link', itemId: action.id, noteId: act2.id }, 'not_a_note');
  const more = seedItems(env, board, 20);
  const action1 = getItem(env.db, board.id, action.id);
  more.slice(0, 19).forEach((n) => addLink(env.db, action1, n, env.clock.t));
  assert.equal(countLinks(env.db, action.id), 20);
  await refusal(a, { type: 'link', itemId: action.id, noteId: more[19].id }, 'link_limit');
});

test('set_owner and unlink: author and facilitator only', async () => {
  const { board, a, b, note } = await room();
  const action = await makeAction(a, note.id);
  await refusal(b, { type: 'set_owner', itemId: action.id, owner: 'Bo' }, 'forbidden');
  await refusal(b, { type: 'unlink', itemId: action.id, noteId: note.id }, 'forbidden');
  a.send({ type: 'set_owner', itemId: action.id, owner: '  Ann  ', ref: 'o1' });
  const set = await nextOfType(a, 'item_updated');
  assert.equal(set.item.owner, 'Ann');
  assert.equal(set.ref, 'o1');
  a.send({ type: 'unlink', itemId: action.id, noteId: note.id, ref: 'u1' });
  const gone = await nextOfType(a, 'item_updated');
  assert.deepEqual(gone.item.links, []);
  assert.equal(countLinks(env.db, action.id), 0);
  const fac = await joinBoard(env, board, { as: 'facilitator', name: 'Fay' });
  fac.send({ type: 'set_owner', itemId: action.id, owner: '' });
  assert.equal((await nextOfType(fac, 'item_updated')).item.owner, '');
});

test('set_owner over 60 characters fails the schema', async () => {
  const { a, note } = await room();
  const action = await makeAction(a, note.id);
  a.send({ type: 'set_owner', itemId: action.id, owner: 'x'.repeat(61) });
  assert.deepEqual(await nextOfType(a, 'error'), { type: 'error', code: 'bad_message' });
  assert.equal(await a.closed, 1008);
});

test('deleting the linked note leaves the link in the welcome', async () => {
  const { board, a, note } = await room();
  const action = await makeAction(a, note.id);
  env.db.prepare('UPDATE items SET author_id = ? WHERE id = ?').run(a.id, note.id);
  a.send({ type: 'delete', itemId: note.id });
  await nextOfType(a, 'item_deleted');
  const late = await joinBoard(env, board, { name: 'Late' });
  const wire = late.welcome.items.find((i) => i.id === action.id);
  assert.deepEqual(wire.links, [{ noteId: note.id, number: note.number }]);
});

test('set_owner and unlink on a missing or foreign action refuse gone and keep the socket', async () => {
  const { a, note } = await room();
  const foreign = makeBoard(env.db, env.clock);
  const [other] = seedItems(env, foreign, 1);
  const missing = 'z'.repeat(22);
  for (const itemId of [missing, other.id]) {
    await refusal(a, { type: 'set_owner', itemId, owner: 'Ann' }, 'gone');
    await refusal(a, { type: 'unlink', itemId, noteId: note.id }, 'gone');
  }
});

test('a non-author member setting the owner of a deleted action gets gone', async () => {
  const { a, b, note } = await room();
  const action = await makeAction(a, note.id);
  a.send({ type: 'delete', itemId: action.id });
  await nextOfType(a, 'item_deleted');
  await refusal(b, { type: 'set_owner', itemId: action.id, owner: 'Bo' }, 'gone');
});

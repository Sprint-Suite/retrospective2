'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { listActivity } = require('../lib/activity');
const { getItem } = require('../lib/items');
const {
  startServer,
  makeBoard,
  hello,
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

const types = (messages) => messages.map((m) => m.type);
const revisionOf = (board) =>
  env.db.prepare('SELECT revision FROM boards WHERE id = ?').get(board.id).revision;
const refused = (code, itemId, extra = {}) => ({ type: 'refused', code, itemId, ...extra });
const save = (itemId, version, text, extra = {}) => ({
  type: 'edit_save',
  itemId,
  version,
  text,
  ...extra,
});

// Ann and Ben welcomed; Ann has created a note and still holds its edit lease.
async function room() {
  const board = makeBoard(env.db, env.clock);
  const a = await joinBoard(env, board, { name: 'Ann' });
  const b = await joinBoard(env, board, { name: 'Ben' });
  await nextOfType(a, 'activity');
  a.send({ type: 'create', kind: 'note', ...GEO });
  const mine = await collectUntil(a, 'activity');
  const theirs = await collectUntil(b, 'activity');
  return { board, a, b, item: mine[0].item, mine, theirs };
}

// A facilitator joins; Ann and Ben drain the join's team and activity events.
async function joinFay(board, a, b) {
  const f = await joinBoard(env, board, { as: 'facilitator', name: 'Fay' });
  for (const c of [a, b]) await nextOfType(c, 'activity');
  return f;
}

// Proves nothing else was queued for `clients`: each one's next message is this marker,
// a hold on a fresh note, which leaves every edit lease alone.
async function nothingPending(board, sender, clients) {
  const [marker] = seedItems(env, board, 1);
  sender.send({ type: 'hold', itemId: marker.id });
  for (const c of clients)
    assert.deepEqual(await c.next(), { type: 'held', itemId: marker.id, by: sender.id });
  sender.send({ type: 'release', itemId: marker.id, ...GEO });
  for (const c of clients) assert.equal((await c.next()).type, 'released');
}

// Resolves once the server has handled everything `client` sent before it.
async function settled(client) {
  const itemId = 'A'.repeat(22);
  client.send({ type: 'edit_renew', itemId });
  assert.deepEqual(await client.next(), refused('not_editing', itemId));
}

test('the creator gets the edit lease and others see empty text until the save', async () => {
  const { a, item, mine, theirs } = await room();
  assert.deepEqual(types(mine), ['item_created', 'editing', 'activity']);
  assert.deepEqual(mine[1], { type: 'editing', itemId: item.id, by: a.id });
  assert.equal(theirs[0].item.text, '');
  assert.deepEqual(theirs[1], { type: 'editing', itemId: item.id, by: a.id });
});

test('an author save reaches everyone verbatim, ends the lease and logs edited', async () => {
  const { board, a, b, item } = await room();
  a.send(save(item.id, item.version, '  hi  ', { ref: 's1' }));
  const seen = await collectUntil(b, 'activity');
  assert.deepEqual(types(seen), ['item_edited', 'edit_ended', 'activity']);
  const [edited, ended, { entry }] = seen;
  assert.equal('ref' in edited, false);
  assert.equal(edited.rev, revisionOf(board));
  assert.deepEqual(edited.item, { ...item, text: '  hi  ', version: item.version + 1 });
  assert.deepEqual(ended, { type: 'edit_ended', itemId: item.id, by: a.id });
  assert.deepEqual([entry.kind, entry.ref, entry.detail], ['edited', '#1', null]);
  assert.equal((await nextOfType(a, 'item_edited')).ref, 's1');
  assert.equal(getItem(env.db, board.id, item.id).text, '  hi  ');
  assert.equal(listActivity(env.db, board.id).at(-1).kind, 'edited');
  assert.equal(env.logs().includes('  hi  '), false);
});

test('a non-author is forbidden; a facilitator may edit once the lease is free', async () => {
  const { board, a, b, item } = await room();
  const f = await joinFay(board, a, b);
  b.send({ type: 'edit_start', itemId: item.id, ref: 'e1' });
  assert.deepEqual(await nextOfType(b, 'refused'), refused('forbidden', item.id, { ref: 'e1' }));
  b.send(save(item.id, item.version, 'nope'));
  assert.deepEqual(await nextOfType(b, 'refused'), refused('forbidden', item.id));
  f.send({ type: 'edit_start', itemId: item.id });
  assert.deepEqual(await nextOfType(f, 'refused'), refused('being_edited', item.id));
  a.send({ type: 'edit_end', itemId: item.id });
  assert.deepEqual(await nextOfType(b, 'edit_ended'), {
    type: 'edit_ended',
    itemId: item.id,
    by: a.id,
  });
  f.send({ type: 'edit_start', itemId: item.id });
  assert.deepEqual(await nextOfType(b, 'editing'), { type: 'editing', itemId: item.id, by: f.id });
  a.send({ type: 'edit_start', itemId: item.id });
  assert.deepEqual(await nextOfType(a, 'refused'), refused('being_edited', item.id));
  a.send(save(item.id, item.version, 'mine'));
  assert.deepEqual(await nextOfType(a, 'refused'), refused('being_edited', item.id));
  assert.equal(getItem(env.db, board.id, item.id).text, '');
});

test('a save on an old version is refused stale with the current text and changes nothing', async () => {
  const { board, a, b, item } = await room();
  a.send(save(item.id, item.version, 'first'));
  await nextOfType(b, 'activity');
  const before = revisionOf(board);
  a.send(save(item.id, item.version, 'second', { ref: 's2' }));
  assert.deepEqual(
    await nextOfType(a, 'refused'),
    refused('stale', item.id, { ref: 's2', current: { version: item.version + 1, text: 'first' } }),
  );
  assert.equal(revisionOf(board), before);
  assert.equal(getItem(env.db, board.id, item.id).text, 'first');
  await nothingPending(board, a, [b]);
});

test('a save carrying the pre-delete version after delete and restore is stale', async () => {
  const { board, a, b, item } = await room();
  a.send({ type: 'delete', itemId: item.id });
  await nextOfType(b, 'activity');
  a.send({ type: 'restore', itemId: item.id });
  await nextOfType(b, 'activity');
  a.send(save(item.id, item.version, 'late'));
  const { current } = await nextOfType(a, 'refused');
  assert.deepEqual(current, { version: item.version + 2, text: '' });
  assert.equal(getItem(env.db, board.id, item.id).text, '');
});

test('a note deleted mid-edit ends the lease; the late save and edit_start are gone', async () => {
  const { board, a, b, item } = await room();
  const f = await joinFay(board, a, b);
  f.send({ type: 'delete', itemId: item.id });
  const seen = await collectUntil(b, 'activity');
  assert.deepEqual(types(seen), ['item_deleted', 'edit_ended', 'activity']);
  a.send(save(item.id, item.version + 1, 'late', { ref: 'z' }));
  assert.deepEqual(await nextOfType(a, 'refused'), refused('gone', item.id, { ref: 'z' }));
  a.send({ type: 'edit_start', itemId: item.id });
  assert.deepEqual(await nextOfType(a, 'refused'), refused('gone', item.id));
  a.send({ type: 'edit_renew', itemId: item.id });
  assert.deepEqual(await nextOfType(a, 'refused'), refused('not_editing', item.id));
  a.send({ type: 'edit_end', itemId: item.id });
  await nothingPending(board, a, [a, b]);
  assert.equal(getItem(env.db, board.id, item.id).text, '');
});

test('edit_renew from a revoked facilitator ends the lease and refuses forbidden', async () => {
  const { board, a, b, item } = await room();
  const f = await joinFay(board, a, b);
  a.send({ type: 'edit_end', itemId: item.id });
  for (const c of [a, b, f]) await nextOfType(c, 'edit_ended');
  f.send({ type: 'edit_start', itemId: item.id });
  for (const c of [a, b, f]) await nextOfType(c, 'editing');
  env.db
    .prepare('UPDATE boards SET facilitator_gen = facilitator_gen + 1 WHERE id = ?')
    .run(board.id);
  f.send({ type: 'edit_renew', itemId: item.id, ref: 'r9' });
  assert.deepEqual(await nextOfType(f, 'refused'), refused('forbidden', item.id, { ref: 'r9' }));
  const ended = { type: 'edit_ended', itemId: item.id, by: f.id };
  assert.deepEqual(await nextOfType(f, 'edit_ended'), ended);
  assert.deepEqual(await nextOfType(a, 'edit_ended'), ended);
  assert.deepEqual(await nextOfType(b, 'edit_ended'), ended);
});

test('a lease lapses after 30 s, and the late save with the right version is accepted', async () => {
  const { board, a, b, item } = await room();
  env.clock.t += 30001;
  env.wsServer.expireLeases();
  assert.deepEqual(await b.next(), { type: 'edit_ended', itemId: item.id, by: a.id });
  a.send({ type: 'edit_renew', itemId: item.id, ref: 'r' });
  assert.deepEqual(await nextOfType(a, 'refused'), refused('not_editing', item.id, { ref: 'r' }));
  a.send(save(item.id, item.version, 'late'));
  assert.deepEqual(types(await collectUntil(b, 'activity')), ['item_edited', 'activity']);
  assert.equal(getItem(env.db, board.id, item.id).text, 'late');
});

test('edit_renew and a repeat edit_start keep the lease alive without a broadcast', async () => {
  const { board, a, b, item } = await room();
  env.clock.t += 20000;
  a.send({ type: 'edit_renew', itemId: item.id });
  await settled(a);
  env.clock.t += 20000;
  a.send({ type: 'edit_start', itemId: item.id, ref: 'again' });
  assert.deepEqual(await a.next(), { type: 'editing', itemId: item.id, by: a.id, ref: 'again' });
  env.clock.t += 20000;
  env.wsServer.expireLeases();
  await nothingPending(board, a, [a, b]);
  env.clock.t += 10001;
  env.wsServer.expireLeases();
  const ended = await nextOfType(b, 'edit_ended');
  assert.deepEqual(ended, { type: 'edit_ended', itemId: item.id, by: a.id });
});

test('edit_start on another note ends the lease on the first', async () => {
  const { board, a, b, item } = await room();
  const [other] = seedItems(env, board, 1, { authorId: a.id });
  a.send({ type: 'edit_start', itemId: other.id });
  assert.deepEqual(await b.next(), { type: 'edit_ended', itemId: item.id, by: a.id });
  assert.deepEqual(await b.next(), { type: 'editing', itemId: other.id, by: a.id });
  const late = await joinBoard(env, board, { name: 'Late' });
  assert.deepEqual(late.welcome.edits, [{ itemId: other.id, by: a.id }]);
});

test("a create ends the creator's lease on its previous note", async () => {
  const { board, a, b, item } = await room();
  a.send({ type: 'create', kind: 'note', ...GEO });
  const seen = await collectUntil(b, 'activity');
  assert.deepEqual(types(seen), ['item_created', 'edit_ended', 'editing', 'activity']);
  assert.deepEqual(seen[1], { type: 'edit_ended', itemId: item.id, by: a.id });
  const late = await joinBoard(env, board, { name: 'Late' });
  assert.deepEqual(late.welcome.edits, [{ itemId: seen[0].item.id, by: a.id }]);
});

test('edit_end by a socket without the lease does nothing; the holder ends it', async () => {
  const { board, a, b, item } = await room();
  const f = await joinFay(board, a, b);
  f.send({ type: 'edit_end', itemId: item.id });
  b.send({ type: 'edit_renew', itemId: item.id });
  assert.deepEqual(await nextOfType(b, 'refused'), refused('not_editing', item.id));
  await nothingPending(board, a, [a, f]);
  a.send({ type: 'edit_end', itemId: item.id, ref: 'end' });
  assert.deepEqual(await a.next(), { type: 'edit_ended', itemId: item.id, by: a.id, ref: 'end' });
  assert.deepEqual(await f.next(), { type: 'edit_ended', itemId: item.id, by: a.id });
});

test("closing a second tab keeps the first tab's edit lease, which that tab cannot use", async () => {
  const { board, a, b, item } = await room();
  const token = a.welcome.participantToken;
  const { client: tab } = await hello(env.url, { boardId: board.id, participantToken: token });
  await nextOfType(b, 'team');
  tab.send({ type: 'edit_start', itemId: item.id });
  assert.deepEqual(await tab.next(), refused('being_edited', item.id));
  tab.send(save(item.id, item.version, 'tab'));
  assert.deepEqual(await tab.next(), refused('being_edited', item.id));
  tab.close();
  assert.deepEqual(types(await collectUntil(b, 'team')), ['team']);
  a.send(save(item.id, item.version, 'kept'));
  assert.deepEqual(types(await collectUntil(b, 'activity')), [
    'item_edited',
    'edit_ended',
    'activity',
  ]);
});

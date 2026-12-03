'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket: WsClient } = require('ws');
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
const PLACED = new Set(['drag', 'release']);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let env;
test.beforeEach(async () => {
  env = await startServer();
});
test.afterEach(() => env.stop());

const types = (messages) => messages.map((m) => m.type);
const message = (type, itemId, extra = {}) => ({
  type,
  itemId,
  ...(PLACED.has(type) ? GEO : {}),
  ...extra,
});
const refused = (code, itemId) => ({ type: 'refused', code, itemId });

// Board with Ann and Ben welcomed, a note authored by Ann, and both queues drained.
async function room() {
  const board = makeBoard(env.db, env.clock);
  const a = await joinBoard(env, board, { name: 'Ann' });
  const b = await joinBoard(env, board, { name: 'Ben' });
  await nextOfType(a, 'activity');
  const [item] = seedItems(env, board, 1, { authorId: a.id });
  return { board, a, b, item };
}

async function hold(holder, others, itemId) {
  holder.send({ type: 'hold', itemId });
  for (const c of [holder, ...others]) await nextOfType(c, 'held');
}

test('a second hold is refused held; only the holder may drag or release', async () => {
  const { a, b, item } = await room();
  a.send({ type: 'hold', itemId: item.id, ref: 'h1' });
  assert.deepEqual(await a.next(), { type: 'held', itemId: item.id, by: a.id, ref: 'h1' });
  assert.deepEqual(await b.next(), { type: 'held', itemId: item.id, by: a.id });
  b.send({ type: 'hold', itemId: item.id });
  assert.deepEqual(await b.next(), refused('held', item.id));
  b.send(message('drag', item.id, { x: 300 }));
  b.send(message('release', item.id, { x: 300 }));
  assert.deepEqual(await b.next(), refused('not_held', item.id));
  a.send(message('drag', item.id, { x: 50 }));
  assert.deepEqual(await b.next(), { type: 'dragging', itemId: item.id, ...GEO, x: 50 });
  a.send(message('release', item.id, { x: 50 }));
  assert.deepEqual(types(await collectUntil(a, 'released')), ['item_moved', 'released']);
});

test('closing the dragging tab releases the hold and keeps the persisted position', async () => {
  const { board, a, b, item } = await room();
  await hold(a, [b], item.id);
  a.send(message('drag', item.id, { x: 300 }));
  await nextOfType(b, 'dragging');
  a.close();
  assert.deepEqual(await b.next(), { type: 'released', itemId: item.id, by: a.id });
  assert.equal(getItem(env.db, board.id, item.id).x, GEO.x);
});

test("a second tab cannot use the first tab's hold, and closing it keeps the leases", async () => {
  const { board, a, b } = await room();
  a.send({ type: 'create', kind: 'note', ...GEO });
  const { item } = await nextOfType(b, 'item_created');
  await hold(a, [b], item.id);
  const token = a.welcome.participantToken;
  const { client: tab } = await hello(env.url, { boardId: board.id, participantToken: token });
  tab.send(message('drag', item.id, { x: 300 }));
  tab.send(message('release', item.id));
  assert.deepEqual(await tab.next(), refused('not_held', item.id));
  await nextOfType(b, 'team');
  tab.close();
  assert.deepEqual(types(await collectUntil(b, 'team')), ['team']);
  a.send(message('release', item.id));
  assert.deepEqual(await b.next(), { type: 'released', itemId: item.id, by: a.id });
  const late = await joinBoard(env, board, { name: 'Late' });
  assert.deepEqual(late.welcome.edits, [{ itemId: item.id, by: a.id }]);
});

test('a note deleted mid-drag ends the hold, and the late release is refused gone', async () => {
  const { a, b, item } = await room();
  await hold(b, [a], item.id);
  a.send({ type: 'delete', itemId: item.id });
  assert.deepEqual(types(await collectUntil(b, 'released')), ['item_deleted', 'released']);
  b.send(message('release', item.id));
  assert.deepEqual(await nextOfType(b, 'refused'), refused('gone', item.id));
  b.send(message('hold', item.id));
  assert.deepEqual(await nextOfType(b, 'refused'), refused('gone', item.id));
});

test('40 drags in one second deliver at most 30 and keep the socket', async () => {
  const { a, b, item } = await room();
  await hold(a, [b], item.id);
  for (let i = 0; i < 40; i += 1) a.send(message('drag', item.id, { x: 11 + i }));
  a.send(message('release', item.id));
  const seen = await collectUntil(b, 'released');
  const drags = seen.filter((m) => m.type === 'dragging').length;
  assert.ok(drags > 0 && drags <= 30, `delivered ${drags}`);
  assert.equal(a.sock.readyState, WsClient.OPEN);
});

test('40 drags a second for 3 s, then a release, is accepted', async () => {
  const { a, b, item } = await room();
  await hold(a, [b], item.id);
  for (let tick = 0; tick < 30; tick += 1) {
    for (let i = 0; i < 4; i += 1) a.send(message('drag', item.id, { x: 20 + i }));
    await delay(100);
  }
  a.send(message('release', item.id, { x: 30 }));
  const seen = await collectUntil(a, 'released');
  assert.equal(seen.at(-2).type, 'item_moved');
  assert.equal(a.sock.readyState, WsClient.OPEN);
});

test('a hold on a second item releases the first; a repeat hold answers only the sender', async () => {
  const { board, a, b, item } = await room();
  const [other] = seedItems(env, board, 1, { authorId: a.id });
  await hold(a, [b], item.id);
  a.send({ type: 'hold', itemId: other.id });
  assert.deepEqual(await b.next(), { type: 'released', itemId: item.id, by: a.id });
  assert.deepEqual(await b.next(), { type: 'held', itemId: other.id, by: a.id });
  a.send({ type: 'hold', itemId: other.id, ref: 'again' });
  assert.deepEqual(await nextOfType(a, 'held'), { type: 'held', itemId: other.id, by: a.id });
  assert.deepEqual(await a.next(), { type: 'held', itemId: other.id, by: a.id, ref: 'again' });
  b.send({ type: 'hold', itemId: item.id });
  assert.deepEqual(await b.next(), { type: 'held', itemId: item.id, by: b.id });
});

test('300 sequential holds from one socket leave at most one hold', async () => {
  const { board, a, item } = await room();
  const ids = [item.id, ...seedItems(env, board, 299).map((i) => i.id)];
  for (const itemId of ids) {
    a.send({ type: 'hold', itemId });
    await delay(15);
  }
  const last = ids.at(-1);
  let msg = await a.next();
  while (msg.type !== 'held' || msg.itemId !== last) msg = await a.next();
  const late = await joinBoard(env, board, { name: 'Late' });
  assert.deepEqual(late.welcome.holds, [{ itemId: last, by: a.id }]);
});

test('a hold lapses after 10 s and is announced', async () => {
  const { a, b, item } = await room();
  await hold(a, [b], item.id);
  env.clock.t += 10001;
  env.wsServer.expireLeases();
  assert.deepEqual(await b.next(), { type: 'released', itemId: item.id, by: a.id });
  a.send(message('release', item.id, { ref: 'late' }));
  assert.deepEqual(await nextOfType(a, 'refused'), {
    ...refused('not_held', item.id),
    ref: 'late',
  });
});

// Rows for ids from another board. expect: refusal code, or null when nothing is sent anywhere.
const CROSS_BOARD = [
  { type: 'hold', expect: 'gone' },
  { type: 'drag', expect: null },
  { type: 'release', expect: 'gone' },
  { type: 'delete', expect: 'gone' },
  { type: 'restore', expect: 'gone', deleted: true },
  { type: 'edit_start', expect: 'gone' },
  { type: 'edit_renew', expect: 'not_editing' },
  { type: 'edit_save', expect: 'gone', extra: { version: 1, text: 'x' } },
  { type: 'edit_end', expect: null },
];

// Rows sent by a member who is neither author nor facilitator.
const NOT_AUTHOR = [
  { type: 'delete' },
  { type: 'restore', deleted: true },
  { type: 'edit_start' },
  { type: 'edit_save', extra: { version: 1, text: 'x' } },
];

async function otherBoard() {
  const board = makeBoard(env.db, env.clock, 'Other');
  const x = await joinBoard(env, board, { name: 'Xan' });
  const [live] = seedItems(env, board, 1, { authorId: x.id });
  const [deleted] = seedItems(env, board, 1, { authorId: x.id, deleted: true });
  await hold(x, [], live.id);
  x.send({ type: 'edit_start', itemId: live.id });
  await nextOfType(x, 'editing');
  return { board, x, live, deleted };
}

// Each socket sees exactly the sentinel's events, so the row before it delivered nothing.
async function sentinel({ a, b, item }, { x, live }) {
  a.send({ type: 'hold', itemId: item.id });
  assert.equal((await a.next()).type, 'held');
  assert.equal((await b.next()).type, 'held');
  a.send(message('release', item.id));
  assert.equal((await a.next()).type, 'released');
  assert.equal((await b.next()).type, 'released');
  x.send({ type: 'hold', itemId: live.id });
  assert.equal((await x.next()).type, 'held');
}

test('an item id from another board touches nothing there', async () => {
  const here = await room();
  const there = await otherBoard();
  for (const row of CROSS_BOARD) {
    const target = row.deleted ? there.deleted : there.live;
    here.a.send(message(row.type, target.id, row.extra));
    if (row.expect) assert.deepEqual(await here.a.next(), refused(row.expect, target.id), row.type);
    await sentinel(here, there);
  }
  assert.equal(getItem(env.db, there.board.id, there.live.id).deleted_at, null);
  assert.equal(getItem(env.db, there.board.id, there.live.id).x, GEO.x);
  assert.notEqual(getItem(env.db, there.board.id, there.deleted.id).deleted_at, null);
  assert.equal(getItem(env.db, there.board.id, there.live.id).text, '');
  const late = await joinBoard(env, there.board, { name: 'Late' });
  assert.deepEqual(late.welcome.edits, [{ itemId: there.live.id, by: there.x.id }]);
});

test('a member who is not the author is refused forbidden', async () => {
  const here = await room();
  const [deleted] = seedItems(env, here.board, 1, { authorId: here.a.id, deleted: true });
  for (const row of NOT_AUTHOR) {
    const target = row.deleted ? deleted : here.item;
    here.b.send(message(row.type, target.id, row.extra));
    assert.deepEqual(await here.b.next(), refused('forbidden', target.id), row.type);
  }
  assert.equal(getItem(env.db, here.board.id, here.item.id).deleted_at, null);
  assert.notEqual(getItem(env.db, here.board.id, deleted.id).deleted_at, null);
  assert.equal(getItem(env.db, here.board.id, here.item.id).text, '');
});

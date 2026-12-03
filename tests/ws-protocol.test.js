'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket: WsClient } = require('ws');
const { broadcast } = require('../lib/ws/broadcast');
const { refuse } = require('../lib/ws/routes');
const {
  startServer,
  makeBoard,
  hello,
  teamJoin: joinTeam,
  nextOfType,
} = require('./helpers/wsHarness');

const ITEM = 'A'.repeat(22);
const ITEM2 = 'B'.repeat(22);
const GEO = { x: 0, y: 0, w: 180, h: 130 };
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fakeSocket() {
  const sent = [];
  return { OPEN: 1, readyState: 1, sent, send: (s) => sent.push(JSON.parse(s)) };
}

test('broadcast echoes ref only to the origin and skips except', () => {
  const [origin, other, skipped] = [fakeSocket(), fakeSocket(), fakeSocket()];
  const ctx = { presence: { boardSockets: () => [origin, other, skipped] } };
  broadcast(ctx, 'b', { type: 'x' }, { origin, ref: 'r1', except: skipped });
  broadcast(ctx, 'b', { type: 'y' }, { origin });
  assert.deepEqual(origin.sent, [{ type: 'x', ref: 'r1' }, { type: 'y' }]);
  assert.deepEqual(other.sent, [{ type: 'x' }, { type: 'y' }]);
  assert.deepEqual(skipped.sent, [{ type: 'y' }]);
});

test('refuse sends only the fields that are present', () => {
  const ws = fakeSocket();
  refuse({ ws }, 'held', { itemId: ITEM });
  refuse({ ws }, 'stale', { ref: 'r', itemId: ITEM, current: { version: 2, text: 't' } });
  assert.deepEqual(ws.sent, [
    { type: 'refused', code: 'held', itemId: ITEM },
    { type: 'refused', code: 'stale', ref: 'r', itemId: ITEM, current: { version: 2, text: 't' } },
  ]);
});

let env;
const delivered = [];
const holdAndEdit = (ctx, conn, msg) => {
  ctx.holds.acquire(conn, msg.itemId, ctx.now());
  ctx.edits.acquire(conn, msg.itemId, ctx.now());
};
test.beforeEach(async () => {
  delivered.length = 0;
  env = await startServer({
    routes: { drag: (_ctx, _conn, msg) => delivered.push(msg), hold: holdAndEdit },
  });
});
test.afterEach(() => env.stop());

const teamJoin = (board, name) => joinTeam(env.url, board, name);

test('a valid message with no route is refused unsupported and keeps the socket', async () => {
  const board = makeBoard(env.db, env.clock);
  const { client } = await teamJoin(board);
  client.send({ type: 'delete', itemId: ITEM, ref: 'r1' });
  assert.deepEqual(await client.next(), { type: 'refused', code: 'unsupported', ref: 'r1' });
  client.send({ type: 'restore', itemId: ITEM });
  assert.deepEqual(await client.next(), { type: 'refused', code: 'unsupported' });
  assert.equal(client.sock.readyState, WsClient.OPEN);
});

test('a session message failing its schema is a fatal bad_message', async () => {
  const board = makeBoard(env.db, env.clock);
  const { client } = await teamJoin(board);
  client.send({ type: 'drag', itemId: ITEM, ...GEO, x: -1 });
  assert.deepEqual(await client.next(), { type: 'error', code: 'bad_message' });
  assert.equal(await client.closed, 1008);
  assert.equal(delivered.length, 0);
});

test('drags beyond 30 a second are dropped silently, even past the close verdict', async () => {
  const board = makeBoard(env.db, env.clock);
  const { client } = await teamJoin(board);
  for (let i = 0; i < 40; i += 1) client.send({ type: 'drag', itemId: ITEM, ...GEO });
  await delay(1100);
  assert.equal(delivered.length, 30);
  for (let i = 0; i < 40; i += 1) client.send({ type: 'drag', itemId: ITEM, ...GEO });
  await delay(300);
  assert.equal(delivered.length, 60);
  assert.equal(client.sock.readyState, WsClient.OPEN);
});

test('closing a socket releases its holds and edits and tells the board', async () => {
  const board = makeBoard(env.db, env.clock);
  const watcher = await teamJoin(board, 'Watcher');
  const tabA = await teamJoin(board);
  const tabB = await hello(env.url, {
    boardId: board.id,
    participantToken: tabA.reply.participantToken,
  });
  tabA.client.send({ type: 'hold', itemId: ITEM });
  tabB.client.send({ type: 'hold', itemId: ITEM2 });
  await delay(100);
  tabB.client.close();
  const by = tabA.reply.participantId;
  assert.deepEqual(await nextOfType(watcher.client, 'released'), {
    type: 'released',
    itemId: ITEM2,
    by,
  });
  assert.deepEqual(await nextOfType(watcher.client, 'edit_ended'), {
    type: 'edit_ended',
    itemId: ITEM2,
    by,
  });
  const late = await teamJoin(board, 'Late');
  assert.deepEqual(late.reply.holds, [{ itemId: ITEM, by }]);
  assert.deepEqual(late.reply.edits, [{ itemId: ITEM, by }]);
});

test('expiry is announced only on the board that held the lease', async () => {
  const board = makeBoard(env.db, env.clock);
  const other = makeBoard(env.db, env.clock, 'Other');
  const holder = await teamJoin(board, 'Holder');
  const outsider = await teamJoin(other, 'Outsider');
  holder.client.send({ type: 'hold', itemId: ITEM });
  await delay(100);
  env.clock.t += 10000;
  env.wsServer.expireLeases();
  assert.deepEqual(await holder.client.next(), {
    type: 'released',
    itemId: ITEM,
    by: holder.reply.participantId,
  });
  env.clock.t += 20000;
  env.wsServer.expireLeases();
  assert.equal((await holder.client.next()).type, 'edit_ended');
  outsider.client.send({ type: 'delete', itemId: ITEM });
  assert.equal((await outsider.client.next()).type, 'refused');
});

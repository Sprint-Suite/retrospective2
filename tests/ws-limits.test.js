'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket: WsClient } = require('ws');
const { promoteToFacilitator } = require('../lib/boards');
const { LIMITS, createUnauthGate, createMessageRate } = require('../lib/ws/limits');
const { broadcast } = require('../lib/ws/broadcast');
const {
  ORIGIN,
  startServer,
  makeBoard,
  openClient,
  hello,
  nextOfType,
} = require('./helpers/wsHarness');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const HOLD = { type: 'hold', itemId: 'A'.repeat(22) };
const EDIT_END = { type: 'edit_end', itemId: 'A'.repeat(22) };
const DELETE = { type: 'delete', itemId: 'A'.repeat(22) };

test('unauth gate caps per address and globally, and release frees the slot', () => {
  const gate = createUnauthGate({ perAddress: 2, global: 3 });
  const a1 = gate.admit('a');
  assert.equal(typeof gate.admit('a'), 'function');
  assert.equal(gate.admit('a'), null);
  assert.equal(typeof gate.admit('b'), 'function');
  assert.equal(gate.admit('c'), null);
  a1();
  a1();
  assert.equal(typeof gate.admit('c'), 'function');
  assert.equal(gate.size(), 3);
});

test('message rate drops the first excess window and closes on the second', () => {
  const clock = { t: 1000 };
  const rate = createMessageRate({ perSecond: 3, now: () => clock.t });
  const run = (n) => Array.from({ length: n }, () => rate.hit());
  assert.deepEqual(run(5), ['ok', 'ok', 'ok', 'drop', 'drop']);
  clock.t += 1000;
  assert.deepEqual(run(4), ['ok', 'ok', 'ok', 'close']);
});

test('message rate forgives an excess window followed by a quiet one', () => {
  const clock = { t: 0 };
  const rate = createMessageRate({ perSecond: 1, now: () => clock.t });
  assert.deepEqual([rate.hit(), rate.hit()], ['ok', 'drop']);
  clock.t += 1500;
  assert.equal(rate.hit(), 'ok');
  clock.t += 1000;
  assert.deepEqual([rate.hit(), rate.hit()], ['ok', 'drop']);
});

test('message rate windows follow elapsed time, not the wall clock', (t) => {
  let mono = 0;
  let wall = 1_000_000;
  t.mock.method(performance, 'now', () => mono);
  t.mock.method(Date, 'now', () => wall);
  const rate = createMessageRate({ perSecond: 1 });
  assert.deepEqual([rate.hit(), rate.hit()], ['ok', 'drop']);
  mono += 1100;
  wall += 600;
  assert.equal(rate.hit(), 'ok');
});

let env;
const delivered = [];
test.beforeEach(async () => {
  delivered.length = 0;
  env = await startServer({
    routes: {
      hold: (ctx, conn, msg) => delivered.push({ ctx, conn, msg }),
      edit_end: () => {
        throw new Error('boom');
      },
      delete: () => Promise.reject(new Error('rejected')),
    },
  });
});
test.afterEach(() => env.stop());

test('upgrade is refused with 403 unless Origin matches exactly', async () => {
  const bad = [
    'https://evil.example',
    null,
    'http://sprintretro.uk',
    'https://sprintretro.uk:8443',
    'not a url',
  ];
  for (const origin of bad) {
    await assert.rejects(openClient(env.url, { origin }).opened, /status 403/);
  }
  await openClient(env.url).opened;
});

test('upgrades on any other path are refused', async () => {
  const client = new WsClient(env.url.replace('/ws', '/other'), { headers: { Origin: ORIGIN } });
  const status = await new Promise((resolve) =>
    client.once('unexpected-response', (_req, res) => resolve(res.statusCode)),
  );
  assert.equal(status, 404);
});

test('a 17 KB message closes the socket and the server still answers hello', async () => {
  const board = makeBoard(env.db, env.clock);
  const client = openClient(env.url);
  await client.opened;
  client.send('x'.repeat(17 * 1024));
  assert.equal(await client.closed, 1009);
  const { reply } = await hello(env.url, { boardId: board.id, teamSecret: board.team, name: 'A' });
  assert.equal(reply.type, 'welcome');
});

test('throwing and rejecting routes close only that socket with 1011', async () => {
  const board = makeBoard(env.db, env.clock);
  for (const message of [EDIT_END, DELETE]) {
    const { client } = await hello(env.url, {
      boardId: board.id,
      teamSecret: board.team,
      name: 'A',
    });
    client.send(message);
    assert.equal(await client.closed, 1011);
  }
  const { reply } = await hello(env.url, { boardId: board.id, teamSecret: board.team, name: 'B' });
  assert.equal(reply.type, 'welcome');
  assert.equal(env.logs().includes('rejected'), false);
});

test('a failing sweep is logged and does not throw', async () => {
  env.db.exec('DROP TABLE items; DROP TABLE activity; DROP TABLE participants; DROP TABLE boards;');
  assert.doesNotThrow(() => env.wsServer.sweep());
  assert.ok(env.logs().includes('sweep_failed'));
});

test('a failing lease expiry is logged and does not throw', () => {
  const { clock } = env;
  Object.defineProperty(clock, 't', {
    configurable: true,
    get() {
      throw new RangeError('clock');
    },
  });
  assert.doesNotThrow(() => env.wsServer.expireLeases());
  Object.defineProperty(clock, 't', { value: Date.now(), writable: true });
  const line = JSON.parse(
    env
      .logs()
      .split('\n')
      .find((l) => l.includes('expire_failed')),
  );
  assert.equal(line.err, 'RangeError');
});

test('the 21st unauthenticated socket from one address is refused', async () => {
  const board = makeBoard(env.db, env.clock);
  const address = '203.0.113.9';
  const pending = [];
  for (let i = 0; i < 20; i += 1) {
    const client = openClient(env.url, { address });
    await client.opened;
    pending.push(client);
  }
  await assert.rejects(openClient(env.url, { address }).opened, /status 429/);
  await openClient(env.url, { address: '203.0.113.10' }).opened;
  pending[0].send({ type: 'hello', boardId: board.id, teamSecret: board.team, name: 'A' });
  assert.equal((await pending[0].next()).type, 'welcome');
  await openClient(env.url, { address }).opened;
});

test('sustained message excess closes with rate_limited', async () => {
  const board = makeBoard(env.db, env.clock);
  const { client } = await hello(env.url, { boardId: board.id, teamSecret: board.team, name: 'A' });
  for (let i = 0; i < 100; i += 1) client.send(HOLD);
  await delay(1100);
  assert.equal(delivered.length, 79, 'hello used one of the 80');
  assert.equal(client.sock.readyState, WsClient.OPEN);
  for (let i = 0; i < 100; i += 1) client.send(HOLD);
  assert.deepEqual(await client.next(), { type: 'error', code: 'rate_limited' });
  assert.equal(await client.closed, 1008);
});

test('routes get the context and a connection whose role is read live from the database', async () => {
  const board = makeBoard(env.db, env.clock);
  const { client, reply } = await hello(env.url, {
    boardId: board.id,
    teamSecret: board.team,
    name: 'A',
  });
  client.send({ ...HOLD, ref: 'r1' });
  await delay(100);
  const { ctx, conn, msg } = delivered[0];
  const { session } = conn;
  assert.deepEqual(msg, { ...HOLD, ref: 'r1' });
  assert.equal(ctx.db, env.db);
  assert.equal(session.boardId, board.id);
  assert.equal(session.participantId, reply.participantId);
  assert.equal(session.isFacilitator, false);
  promoteToFacilitator(env.db, reply.participantId);
  assert.equal(session.isFacilitator, true);
});

test('a socket buffering over 1 MiB is terminated once; a healthy peer keeps receiving', async () => {
  const board = makeBoard(env.db, env.clock);
  const join = (name) => hello(env.url, { boardId: board.id, teamSecret: board.team, name });
  const { client: slow } = await join('Slow');
  const { client: peer } = await join('Peer');
  slow.send(HOLD);
  await delay(100);
  const { ctx, conn } = delivered[0];
  Object.defineProperty(conn.ws, 'bufferedAmount', { get: () => LIMITS.maxBufferedBytes + 1 });
  broadcast(ctx, board.id, { type: 'probe', n: 1 });
  broadcast(ctx, board.id, { type: 'probe', n: 2 });
  assert.equal(await slow.closed, 1006);
  assert.deepEqual(await nextOfType(peer, 'probe'), { type: 'probe', n: 1 });
  assert.deepEqual(await nextOfType(peer, 'probe'), { type: 'probe', n: 2 });
  const warnings = env
    .logs()
    .split('\n')
    .filter((l) => l.includes('"code":"slow_consumer"'));
  assert.equal(warnings.length, 1);
  assert.equal(JSON.parse(warnings[0]).level, 40);
});

test('heartbeat terminates a socket that stops answering pings', async () => {
  const silent = new WsClient(env.url, { headers: { Origin: ORIGIN }, autoPong: false });
  const live = openClient(env.url);
  await new Promise((resolve) => silent.once('open', resolve));
  await live.opened;
  const silentClosed = new Promise((resolve) => silent.once('close', resolve));
  env.wsServer.heartbeat();
  await delay(100);
  env.wsServer.heartbeat();
  assert.equal(await silentClosed, 1006);
  assert.equal(live.sock.readyState, WsClient.OPEN);
});

test('close() closes every open socket', async () => {
  const client = openClient(env.url);
  await client.opened;
  env.wsServer.close();
  assert.equal(await client.closed, 1001);
});

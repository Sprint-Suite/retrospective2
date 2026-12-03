'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { WebSocket: WsClient } = require('ws');
const { promoteToFacilitator } = require('../lib/boards');
const { createUnauthGate, createMessageRate } = require('../lib/ws/limits');
const { ORIGIN, startServer, makeBoard, openClient, hello } = require('./helpers/wsHarness');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

let env;
const delivered = [];
test.beforeEach(async () => {
  delivered.length = 0;
  env = await startServer({
    routes: {
      noop: (session, msg) => delivered.push({ session, msg }),
      boom: () => {
        throw new Error('boom');
      },
      reject: () => Promise.reject(new Error('rejected')),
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

// A raw socket that completes the handshake but never answers the close frame.
function rawUpgrade(url) {
  const { port } = new URL(url);
  const socket = net.connect(Number(port), '127.0.0.1');
  socket.write(
    'GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Origin: ${ORIGIN}\r\nSec-WebSocket-Version: 13\r\n` +
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
  );
  const frames = [];
  socket.on('data', (chunk) => frames.push(chunk));
  return { socket, frames };
}

test('no hello within 5 s gets a 1008 close and frees the slot at once', async () => {
  const { socket, frames } = rawUpgrade(env.url);
  await delay(200);
  assert.equal(env.wsServer.unauthCount(), 1);
  await delay(5000);
  const closeFrame = frames.at(-1);
  assert.equal(closeFrame[0], 0x88);
  assert.equal(closeFrame.readUInt16BE(2), 1008);
  assert.equal(socket.destroyed, false);
  assert.equal(env.wsServer.unauthCount(), 0);
  socket.destroy();
});

test('a failed hello frees the unauthenticated slot before the close completes', async () => {
  const client = openClient(env.url);
  await client.opened;
  assert.equal(env.wsServer.unauthCount(), 1);
  client.send('not json');
  assert.deepEqual(await client.next(), { type: 'error', code: 'bad_message' });
  assert.equal(env.wsServer.unauthCount(), 0);
});

test('throwing and rejecting routes close only that socket with 1011', async () => {
  const board = makeBoard(env.db, env.clock);
  for (const type of ['boom', 'reject']) {
    const { client } = await hello(env.url, {
      boardId: board.id,
      teamSecret: board.team,
      name: 'A',
    });
    client.send({ type });
    assert.equal(await client.closed, 1011);
  }
  const { reply } = await hello(env.url, { boardId: board.id, teamSecret: board.team, name: 'B' });
  assert.equal(reply.type, 'welcome');
  assert.equal(env.logs().includes('rejected'), false);
});

test('a failing sweep is logged and does not throw', async () => {
  env.db.exec('DROP TABLE participants; DROP TABLE boards;');
  assert.doesNotThrow(() => env.wsServer.sweep());
  assert.ok(env.logs().includes('sweep_failed'));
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
  for (let i = 0; i < 60; i += 1) client.send({ type: 'noop' });
  await delay(1100);
  assert.equal(delivered.length, 49, 'hello used one of the 50');
  assert.equal(client.sock.readyState, WsClient.OPEN);
  for (let i = 0; i < 60; i += 1) client.send({ type: 'noop' });
  assert.deepEqual(await client.next(), { type: 'error', code: 'rate_limited' });
  assert.equal(await client.closed, 1008);
});

test('routed messages carry a session whose role is read live from the database', async () => {
  const board = makeBoard(env.db, env.clock);
  const { client, reply } = await hello(env.url, {
    boardId: board.id,
    teamSecret: board.team,
    name: 'A',
  });
  client.send({ type: 'noop', n: 1 });
  await delay(100);
  const { session, msg } = delivered[0];
  assert.deepEqual(msg, { type: 'noop', n: 1 });
  assert.equal(session.boardId, board.id);
  assert.equal(session.participantId, reply.participantId);
  assert.equal(session.isFacilitator, false);
  promoteToFacilitator(env.db, reply.participantId);
  assert.equal(session.isFacilitator, true);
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

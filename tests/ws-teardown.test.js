'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createUnauthGate, LIMITS } = require('../lib/ws/limits');
const { createUpgradeHandler } = require('../lib/ws/upgrade');
const { failSocket } = require('../lib/ws/teardown');
const { ORIGIN, startServer, makeBoard, rawClient: openRaw } = require('./helpers/wsHarness');

const DAY = 24 * 3600 * 1000;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function closedWithin(client, ms) {
  const started = Date.now();
  await Promise.race([client.closed, delay(ms)]);
  assert.equal(client.socket.destroyed, true, `transport still open after ${ms} ms`);
  return Date.now() - started;
}

function fakeUpgrade(gate) {
  const socket = new EventEmitter();
  socket.destroy = () => socket.emit('close');
  const ws = {
    OPEN: 1,
    readyState: 1,
    send() {},
    close() {},
    terminate: () => socket.destroy(),
  };
  const wss = { handleUpgrade: (_req, _socket, _head, accept) => accept(ws) };
  const logger = { info() {}, warn() {} };
  const handler = createUpgradeHandler({ wss, gate, publicOrigin: ORIGIN, logger }, (accepted) =>
    failSocket(accepted, 'bad_message', 1008),
  );
  const req = { url: '/ws', headers: { origin: ORIGIN }, socket: { remoteAddress: '203.0.113.5' } };
  handler(req, socket, Buffer.alloc(0));
}

test('a failed socket keeps its slot until the transport closes, at most the fallback', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = createUnauthGate();
  fakeUpgrade(gate);
  assert.equal(gate.size(), 1, 'held while the send has not flushed');
  t.mock.timers.tick(LIMITS.terminateFallbackMs - 1);
  assert.equal(gate.size(), 1);
  t.mock.timers.tick(1);
  assert.equal(gate.size(), 0, 'freed once the fallback destroyed the transport');
});

test('the failSocket fallback timer does not keep the process alive', (t) => {
  const timers = [];
  const realSetTimeout = global.setTimeout;
  t.mock.method(global, 'setTimeout', (fn, ms) => {
    const timer = realSetTimeout(fn, ms);
    timers.push(timer);
    return timer;
  });
  const ws = { OPEN: 1, readyState: 1, send() {}, close() {}, terminate() {} };
  failSocket(ws, null, 1008);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].hasRef(), false);
  clearTimeout(timers[0]);
});

let env;
const raws = [];
const rawClient = (...args) => {
  const client = openRaw(...args);
  raws.push(client);
  return client;
};
test.beforeEach(async () => {
  env = await startServer();
});
test.afterEach(() => {
  raws.splice(0).forEach((client) => client.socket.destroy());
  return env.stop();
});

test('a bad hello destroys a silent client transport promptly and frees its slot', async () => {
  const client = rawClient(env.url);
  await client.upgraded;
  assert.equal(env.wsServer.unauthCount(), 1);
  client.sendText('not json');
  await client.until('bad_message');
  await closedWithin(client, 1500);
  await delay(20);
  assert.equal(env.wsServer.unauthCount(), 0);
});

test('a refused hello destroys a silent client transport', async () => {
  const client = rawClient(env.url);
  await client.upgraded;
  const board = makeBoard(env.db, env.clock);
  client.sendText(
    JSON.stringify({ type: 'hello', boardId: board.id, participantToken: board.team }),
  );
  await client.until('invalid');
  await closedWithin(client, 1500);
});

test('no hello within 5 s sends 1008 then destroys a silent client transport', async () => {
  const client = rawClient(env.url);
  await client.upgraded;
  await delay(LIMITS.helloTimeoutMs + 50);
  const close = client.received().subarray(-4);
  assert.equal(close[0], 0x88);
  assert.equal(close.readUInt16BE(2), 1008);
  assert.equal(env.wsServer.unauthCount(), 1, 'held while the close is pending');
  await closedWithin(client, 1500);
  await delay(20);
  assert.equal(env.wsServer.unauthCount(), 0);
});

test('a swept board destroys a silent client transport', async () => {
  const board = makeBoard(env.db, env.clock);
  const client = rawClient(env.url);
  await client.upgraded;
  const msg = { type: 'hello', boardId: board.id, participantToken: board.creatorToken };
  client.sendText(JSON.stringify(msg));
  await client.until('welcome');
  env.clock.t += 15 * DAY;
  env.wsServer.sweep();
  await client.until('expired');
  await closedWithin(client, 1500);
});

// Each client fails its hello and never answers the close. Open transports
// must stay within the per-address and global caps throughout.
test('silent failing clients in a loop never exceed the unauthenticated caps', async () => {
  const open = new Map();
  let total = 0;
  let maxTotal = 0;
  let maxPerAddress = 0;
  for (let i = 0; i < LIMITS.unauthGlobal + 46; i += 1) {
    const address = `198.51.100.${i % 26}`;
    const client = rawClient(env.url, address);
    if ((await client.upgraded) !== 'HTTP/1.1 101 Switching Protocols') continue;
    open.set(address, (open.get(address) ?? 0) + 1);
    total += 1;
    maxTotal = Math.max(maxTotal, total);
    maxPerAddress = Math.max(maxPerAddress, open.get(address));
    client.closed.then(() => {
      open.set(address, open.get(address) - 1);
      total -= 1;
    });
    client.sendText('not json');
    await client.until('bad_message');
  }
  assert.ok(maxPerAddress <= LIMITS.unauthPerAddress, `per address peaked at ${maxPerAddress}`);
  assert.ok(maxTotal <= LIMITS.unauthGlobal, `total peaked at ${maxTotal}`);
});

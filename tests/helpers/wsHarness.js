'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { Writable } = require('node:stream');
const { WebSocket: WsClient } = require('ws');
const { openDb } = require('../../lib/db');
const { createLogger } = require('../../lib/logger');
const { createBoard, addParticipant } = require('../../lib/boards');
const { newSecret, hashSecret } = require('../../lib/secrets');
const { attachWs } = require('../../lib/ws/server');
const { createItem, softDelete } = require('../../lib/items');

const ORIGIN = 'https://sprintretro.uk';
const CONFIG = { publicOrigin: ORIGIN };

function captureLogger() {
  const lines = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { logger: createLogger({ level: 'info', stream }), logs: () => lines.join('') };
}

async function startServer({ routes } = {}) {
  const db = openDb(':memory:');
  const server = http.createServer();
  const clock = { t: Date.now() };
  const { logger, logs } = captureLogger();
  const wsServer = attachWs(server, { db, logger, config: CONFIG, now: () => clock.t, routes });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `ws://127.0.0.1:${server.address().port}/ws`;
  const stop = async () => {
    wsServer.close();
    await new Promise((resolve) => server.close(resolve));
    db.close();
  };
  return { db, server, wsServer, url, clock, logs, stop };
}

function makeBoard(db, clock, name = 'Sprint 1') {
  const team = newSecret();
  const facilitator = newSecret();
  const creatorToken = newSecret();
  const { id } = createBoard(db, {
    name,
    teamHash: hashSecret(team),
    facilitatorHash: hashSecret(facilitator),
    now: clock.t,
  });
  const creator = addParticipant(db, {
    boardId: id,
    tokenHash: hashSecret(creatorToken),
    name: 'Creator',
    isFacilitator: true,
    now: clock.t,
  });
  return { id, team, facilitator, creatorToken, creatorId: creator.id };
}

// A wait for a message that never comes fails the test instead of hanging the run.
const WAIT_MS = 2000;

function waitForMessage(waiters) {
  return new Promise((resolve, reject) => {
    const waiter = (msg) => {
      clearTimeout(timer);
      resolve(msg);
    };
    const timer = setTimeout(() => {
      waiters.splice(waiters.indexOf(waiter), 1);
      reject(new Error(`no message within ${WAIT_MS} ms`));
    }, WAIT_MS);
    waiters.push(waiter);
  });
}

function openClient(url, { origin = ORIGIN, address } = {}) {
  const headers = {};
  if (origin !== null) headers.Origin = origin;
  if (address) headers['X-Real-IP'] = address;
  const sock = new WsClient(url, { headers });
  const queue = [];
  const waiters = [];
  sock.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (waiters.length) waiters.shift()(msg);
    else queue.push(msg);
  });
  const closed = new Promise((resolve) => sock.on('close', (code) => resolve(code)));
  const opened = new Promise((resolve, reject) => {
    sock.once('open', resolve);
    sock.once('unexpected-response', (_req, res) => reject(new Error(`status ${res.statusCode}`)));
    sock.once('error', reject);
  });
  const next = () => (queue.length ? Promise.resolve(queue.shift()) : waitForMessage(waiters));
  const send = (m) => sock.send(typeof m === 'string' ? m : JSON.stringify(m));
  return { sock, opened, closed, next, send, close: () => sock.close() };
}

async function hello(url, message, options) {
  const client = openClient(url, options);
  await client.opened;
  client.send({ type: 'hello', ...message });
  return { client, reply: await client.next() };
}

const teamJoin = (url, board, name = 'Bob') =>
  hello(url, { boardId: board.id, teamSecret: board.team, name });

// Skips messages of other types; resolves with the first of `type`.
async function nextOfType(client, type) {
  for (;;) {
    const msg = await client.next().catch((err) => {
      throw new Error(`${err.message} waiting for '${type}'`);
    });
    if (msg.type === type) return msg;
  }
}

// A welcomed client on `board`, with its welcome as `welcome` and participant id as `id`.
async function joinBoard(env, board, { as = 'member', name = 'Member' } = {}) {
  const secret =
    as === 'facilitator' ? { facilitatorSecret: board.facilitator } : { teamSecret: board.team };
  const { client, reply } = await hello(env.url, { boardId: board.id, name, ...secret });
  return Object.assign(client, { welcome: reply, id: reply.participantId });
}

// Every message up to and including the first of `type`.
async function collectUntil(client, type) {
  const seen = [];
  for (;;) {
    const msg = await client.next();
    seen.push(msg);
    if (msg.type === type) return seen;
  }
}

// Items written straight to the database; deleted ones get distinct, older deleted_at times.
function seedItems(env, board, count, { deleted = false, authorId = board.creatorId } = {}) {
  const geometry = { x: 10, y: 10, w: 180, h: 130 };
  return env.db.transaction(() =>
    Array.from({ length: count }, (_, i) => {
      const item = createItem(env.db, {
        boardId: board.id,
        kind: 'note',
        authorId,
        geometry,
        now: env.clock.t,
      });
      if (deleted) softDelete(env.db, item, env.clock.t - count + i);
      return item;
    }),
  )();
}

// Every message type a client receives from now on, beside its own queue.
function spy(client) {
  const seen = [];
  client.sock.on('message', (data) => seen.push(JSON.parse(data.toString()).type));
  return seen;
}

// A read-only round trip drains, and proves the arrival of, every earlier event to this
// socket: facilitators get links_checked, members a forbidden refusal.
async function sync(client) {
  client.send({ type: 'check_links', ref: 'sync' });
  for (;;) {
    const msg = await client.next();
    if (msg.ref === 'sync' && (msg.type === 'links_checked' || msg.type === 'refused')) return;
  }
}

// Sends msg with a ref and asserts it is refused with code, echoing the ref.
async function refusedWith(client, msg, code) {
  client.send({ ...msg, ref: 'r1' });
  const got = await nextOfType(client, 'refused');
  assert.equal(got.code, code);
  assert.equal(got.ref, 'r1');
}

// A client frame must be masked; a zero mask leaves the payload as-is.
function maskedTextFrame(text) {
  const payload = Buffer.from(text);
  const short = payload.length < 126;
  const length = short
    ? [0x80 | payload.length]
    : [0x80 | 126, payload.length >> 8, payload.length & 0xff];
  return Buffer.concat([Buffer.from([0x81, ...length, 0, 0, 0, 0]), payload]);
}

// A raw socket that completes the handshake but never answers a close frame.
function rawClient(url, address) {
  const { port } = new URL(url);
  const socket = net.connect(Number(port), '127.0.0.1');
  const realIp = address ? `X-Real-IP: ${address}\r\n` : '';
  socket.write(
    'GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Origin: ${ORIGIN}\r\n${realIp}Sec-WebSocket-Version: 13\r\n` +
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
  );
  let received = Buffer.alloc(0);
  const waiters = [];
  socket.on('data', (chunk) => {
    received = Buffer.concat([received, chunk]);
    waiters.splice(0).forEach((check) => check());
  });
  const closed = new Promise((resolve) => socket.once('close', resolve));
  const until = (needle) =>
    new Promise((resolve) => {
      const check = () => (received.includes(needle) ? resolve() : waiters.push(check));
      check();
    });
  const upgraded = until('\r\n\r\n').then(() => received.toString().split('\r\n')[0]);
  const sendText = (text) => socket.write(maskedTextFrame(text));
  // One write, so the server reads every frame in the same chunk.
  const sendTexts = (texts) => socket.write(Buffer.concat(texts.map(maskedTextFrame)));
  return { socket, closed, upgraded, until, sendText, sendTexts, received: () => received };
}

module.exports = {
  ORIGIN,
  startServer,
  makeBoard,
  openClient,
  hello,
  teamJoin,
  nextOfType,
  joinBoard,
  collectUntil,
  seedItems,
  spy,
  sync,
  refusedWith,
  rawClient,
};

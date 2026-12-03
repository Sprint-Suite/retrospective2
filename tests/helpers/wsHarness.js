'use strict';
const http = require('node:http');
const { Writable } = require('node:stream');
const { WebSocket: WsClient } = require('ws');
const { openDb } = require('../../lib/db');
const { createLogger } = require('../../lib/logger');
const { createBoard, addParticipant } = require('../../lib/boards');
const { newSecret, hashSecret } = require('../../lib/secrets');
const { attachWs } = require('../../lib/ws/server');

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
  const next = () =>
    queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => waiters.push(r));
  const send = (m) => sock.send(typeof m === 'string' ? m : JSON.stringify(m));
  return { sock, opened, closed, next, send, close: () => sock.close() };
}

async function hello(url, message, options) {
  const client = openClient(url, options);
  await client.opened;
  client.send({ type: 'hello', ...message });
  return { client, reply: await client.next() };
}

module.exports = { ORIGIN, startServer, makeBoard, openClient, hello };

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const boards = require('../lib/boards');
const items = require('../lib/items');
const links = require('../lib/links');
const { logActivity } = require('../lib/activity');
const { hashSecret, newSecret } = require('../lib/secrets');
const { buildExport } = require('../lib/exportData');
const { itemsCsv, activityCsv, exportFilename } = require('../lib/csv');
const limits = require('../lib/ws/limits');
const { broadcast } = require('../lib/ws/broadcast');
const { createRoutes } = require('../lib/ws/routes');
const {
  startServer,
  makeBoard,
  hello,
  joinBoard,
  nextOfType,
  collectUntil,
  seedItems,
  sync,
  refusedWith,
} = require('./helpers/wsHarness');

const { LIMITS } = limits;
let env;
test.afterEach(() => env.stop());

async function start(routes) {
  env = await startServer({ routes });
}

const day = () => new Date(env.clock.t).toISOString().slice(0, 10);
const counter = (name) =>
  env.db.prepare('SELECT value FROM counters WHERE day = ? AND name = ?').get(day(), name)?.value ??
  0;

async function room() {
  const board = makeBoard(env.db, env.clock, 'Sprint 12 retro');
  const a = await joinBoard(env, board, { as: 'facilitator', name: 'Ann' });
  const m = await joinBoard(env, board, { name: 'Mo' });
  await sync(a);
  return { board, a, m };
}

function seedContent(board) {
  const [note, gone] = seedItems(env, board, 2);
  items.setText(env.db, note, '=SUM(A1) "quoted", text');
  const action = items.createItem(env.db, {
    boardId: board.id,
    kind: 'action',
    authorId: board.creatorId,
    geometry: { x: 1300, y: 10, w: 180, h: 130 },
    now: env.clock.t,
  });
  links.addLink(env.db, action, note, env.clock.t);
  links.addLink(env.db, action, gone, env.clock.t);
  items.softDelete(env.db, gone, env.clock.t);
}

async function exportAs(client, format, ref = 'e1') {
  client.send({ type: 'export', ref, format });
  for (;;) {
    const msg = await client.next();
    if (msg.ref === ref && (msg.type === 'export' || msg.type === 'refused')) return msg;
  }
}

const BODIES = {
  csv: { body: itemsCsv, mime: 'text/csv;charset=utf-8' },
  activity_csv: { body: activityCsv, mime: 'text/csv;charset=utf-8' },
  json: { body: (exp) => JSON.stringify(exp), mime: 'application/json' },
};

test('a facilitator gets each format built from the export model', async () => {
  await start();
  const { board, a } = await room();
  seedContent(board);
  for (const [format, { body, mime }] of Object.entries(BODIES)) {
    env.clock.t += 3000;
    const exp = buildExport(env.db, board.id, env.clock.t);
    const reply = await exportAs(a, format);
    assert.deepEqual(reply, {
      type: 'export',
      ref: 'e1',
      format,
      filename: exportFilename('Sprint 12 retro', env.clock.t, format),
      mime,
      body: body(exp),
    });
  }
  assert.equal(counter('exports'), 3);
});

test('a member is refused forbidden and nothing is counted', async () => {
  await start();
  const { m } = await room();
  await refusedWith(m, { type: 'export', format: 'csv' }, 'forbidden');
  assert.equal(counter('exports'), 0);
});

test('a facilitator demoted by Regenerate is refused forbidden on rejoin', async () => {
  await start();
  const { board, a } = await room();
  const b = await joinBoard(env, board, { as: 'facilitator', name: 'Bo' });
  a.send({ type: 'regenerate_facilitator', ref: 'g1' });
  await nextOfType(a, 'secrets');
  assert.equal((await collectUntil(b, 'error')).at(-1).code, 'role_revoked');
  const back = await hello(env.url, {
    boardId: board.id,
    participantToken: b.welcome.participantToken,
  });
  assert.equal(back.reply.type, 'welcome');
  await refusedWith(back.client, { type: 'export', format: 'json' }, 'forbidden');
  assert.equal(counter('exports'), 0);
});

test('one export per socket per 3 s', async () => {
  await start();
  const { a } = await room();
  assert.equal((await exportAs(a, 'csv')).type, 'export');
  env.clock.t += 2999;
  const again = await exportAs(a, 'csv', 'e2');
  assert.deepEqual([again.type, again.code], ['refused', 'too_soon']);
  assert.equal(counter('exports'), 1);
  env.clock.t += 1;
  assert.equal((await exportAs(a, 'csv', 'e3')).type, 'export');
  assert.equal(counter('exports'), 2);
});

test('one export per board per 1 s, across facilitators', async () => {
  await start();
  const { board, a } = await room();
  const b = await joinBoard(env, board, { as: 'facilitator', name: 'Bo' });
  assert.equal((await exportAs(a, 'json')).type, 'export');
  env.clock.t += 999;
  const early = await exportAs(b, 'json', 'b1');
  assert.deepEqual([early.type, early.code], ['refused', 'too_soon']);
  env.clock.t += 1;
  assert.equal((await exportAs(b, 'json', 'b2')).type, 'export');
  assert.equal(counter('exports'), 2);
});

test('creating a note counts notes_created; creating an action does not', async () => {
  await start();
  const { m } = await room();
  const geo = { x: 10, y: 10, w: 180, h: 130 };
  m.send({ type: 'create', kind: 'note', ref: 'n1', ...geo });
  const created = await nextOfType(m, 'item_created');
  assert.equal(counter('notes_created'), 1);
  m.send({ type: 'create', kind: 'action', ref: 'a1', ...geo, x: 1300 });
  await nextOfType(m, 'item_created');
  m.send({ type: 'create_action', ref: 'a2', noteId: created.item.id });
  await nextOfType(m, 'item_created');
  assert.equal(counter('notes_created'), 1);
});

test('a too_large refusal is uncounted but throttles the next attempt', async () => {
  await start();
  const { a } = await room();
  const saved = limits.EXPORT_MAX_BYTES;
  limits.EXPORT_MAX_BYTES = 200;
  try {
    const reply = await exportAs(a, 'json');
    assert.deepEqual([reply.type, reply.code], ['refused', 'too_large']);
  } finally {
    limits.EXPORT_MAX_BYTES = saved;
  }
  assert.equal(counter('exports'), 0);
  env.clock.t += 2999;
  const early = await exportAs(a, 'json', 'e2');
  assert.deepEqual([early.type, early.code], ['refused', 'too_soon']);
  env.clock.t += 1;
  assert.equal((await exportAs(a, 'json', 'e3')).type, 'export');
});

// The server socket's bufferedAmount reads as `buffered.bytes`.
async function startWithBuffered(buffered) {
  const real = createRoutes();
  await start({
    ...real,
    export: (ctx, conn, msg) => {
      Object.defineProperty(conn.ws, 'bufferedAmount', {
        configurable: true,
        get: () => buffered.bytes,
      });
      return real.export(ctx, conn, msg);
    },
  });
}

// No throttle is stamped, so the immediate retry is served: the refusal came before any build.
test('a socket that could not take the largest reply is refused busy before building', async () => {
  const buffered = { bytes: LIMITS.maxBufferedBytes - limits.EXPORT_MAX_BYTES + 1 };
  await startWithBuffered(buffered);
  const { a } = await room();
  const reply = await exportAs(a, 'csv');
  assert.deepEqual([reply.type, reply.code], ['refused', 'busy']);
  assert.equal(counter('exports'), 0);
  buffered.bytes = LIMITS.maxBufferedBytes - limits.EXPORT_MAX_BYTES;
  assert.equal((await exportAs(a, 'csv', 'e2')).type, 'export');
  assert.equal(counter('exports'), 1);
});

const CTRL = '\u0001';

// The largest board the protocol can build: every name, text and owner at its
// maximum length in a character JSON escapes to six bytes, every live item an action
// with the most links, and a full activity log with the longest details.
function worstPeople(db, now) {
  const token = newSecret();
  const { id } = boards.createBoard(db, {
    name: CTRL.repeat(60),
    teamHash: hashSecret(newSecret()),
    facilitatorHash: hashSecret(newSecret()),
    now,
  });
  const people = Array.from({ length: 100 }, (_, i) =>
    boards.addParticipant(db, {
      boardId: id,
      tokenHash: hashSecret(i === 0 ? token : newSecret()),
      name: CTRL.repeat(30),
      isFacilitator: i === 0,
      now,
    }),
  ).map((p) => p.id);
  return { id, token, people };
}

function worstItems(db, { id, people }, now) {
  const geometry = { x: 10, y: 10, w: 180, h: 130 };
  const create = (kind, i) =>
    items.createItem(db, { boardId: id, kind, authorId: people[i % 100], geometry, now });
  const notes = Array.from({ length: 20 }, (_, i) => create('note', i));
  const actions = Array.from({ length: 300 }, (_, i) => create('action', i));
  for (const action of actions) {
    items.setText(db, action, CTRL.repeat(500));
    items.setOwner(db, action, CTRL.repeat(60));
    notes.forEach((note) => links.addLink(db, action, note, now));
  }
  notes.forEach((note) => items.softDelete(db, note, now));
  return actions;
}

// Only the 99 people other than the facilitator can be removed; every other row
// carries the longest remaining detail, a move between columns.
function worstActivity(db, { id, people }, actions, now) {
  for (let i = 0; i < 2000; i++) {
    const removal = i < 99;
    logActivity(db, {
      boardId: id,
      actorId: people[i % 100],
      kind: removal ? 'removed' : 'moved',
      item: removal ? null : actions[i % 300],
      detail: removal ? { name: CTRL.repeat(30) } : { from: 'Start Doing', to: 'Start Doing' },
      now,
    });
  }
}

function buildWorstBoard() {
  const { db } = env;
  const now = env.clock.t;
  return db.transaction(() => {
    const board = worstPeople(db, now);
    worstActivity(db, board, worstItems(db, board, now), now);
    return board;
  })();
}

test('the largest constructible board frames its JSON export under 2.5 MB', async () => {
  await start();
  const board = buildWorstBoard();
  const { client } = await hello(env.url, { boardId: board.id, participantToken: board.token });
  let frameBytes = 0;
  client.sock.on('message', (data) => {
    frameBytes = Math.max(frameBytes, data.length);
  });
  const reply = await exportAs(client, 'json', 'r'.repeat(16));
  assert.equal(reply.type, 'export');
  const exp = JSON.parse(reply.body);
  assert.equal(exp.items.length, 300);
  assert.equal(exp.activity.length, 2000);
  assert.equal(exp.team.length, 100);
  assert.ok(frameBytes < 2.5 * 1024 * 1024, `framed ${frameBytes} bytes`);
});

// A stand-in for a server socket: a slow one accumulates everything sent to it.
class FakeSocket extends EventEmitter {
  constructor(reading) {
    super();
    this.OPEN = 1;
    this.readyState = 1;
    this.reading = reading;
    this.bufferedAmount = 0;
    this.received = 0;
    this.terminated = 0;
  }

  send(text) {
    this.received += 1;
    if (!this.reading) this.bufferedAmount += Buffer.byteLength(text);
  }

  terminate() {
    this.terminated += 1;
    this.readyState = 2;
  }
}

test('30 non-reading sockets are each terminated once past the ceiling; a reader keeps up', () => {
  const slow = Array.from({ length: 30 }, () => new FakeSocket(false));
  const reader = new FakeSocket(true);
  const sockets = [...slow, reader];
  const ctx = { presence: { boardSockets: () => sockets } };
  const dropped = [];
  slow.forEach((ws, i) => ws.on('slow_consumer', () => dropped.push(i)));
  const event = { type: 'item_updated', text: 'x'.repeat(64 * 1024) };
  const rounds = Math.ceil(LIMITS.maxBufferedBytes / (64 * 1024)) + 5;
  for (let i = 0; i < rounds; i++) broadcast(ctx, 'board', event);
  assert.equal(LIMITS.maxBufferedBytes, 4 * 1024 * 1024);
  slow.forEach((ws) => {
    assert.equal(ws.terminated, 1);
    assert.ok(ws.bufferedAmount > LIMITS.maxBufferedBytes);
  });
  assert.equal(dropped.length, 30);
  assert.equal(reader.terminated, 0);
  assert.equal(reader.received, rounds);
});

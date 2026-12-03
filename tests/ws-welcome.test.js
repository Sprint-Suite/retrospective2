'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createItem, toClient } = require('../lib/items');
const { GEOMETRY } = require('../lib/geometry');
const {
  startServer,
  makeBoard,
  hello,
  openClient,
  teamJoin: joinTeam,
  nextOfType,
} = require('./helpers/wsHarness');

const ITEM = 'A'.repeat(22);

let env;
test.beforeEach(async () => {
  env = await startServer({
    routes: { hold: (ctx, conn, msg) => ctx.holds.acquire(conn, msg.itemId, ctx.now()) },
  });
});
test.afterEach(() => env.stop());

const teamJoin = (board, name) => joinTeam(env.url, board, name);
const activityRows = () => env.db.prepare('SELECT COUNT(*) AS n FROM activity').get().n;

test('a first join is welcomed with an empty board and its own joined entry', async () => {
  const board = makeBoard(env.db, env.clock);
  const { reply } = await teamJoin(board);
  assert.equal(reply.revision, 0);
  assert.deepEqual(reply.items, []);
  assert.deepEqual(reply.holds, []);
  assert.deepEqual(reply.edits, []);
  assert.equal(reply.activity.length, 1);
  const [entry] = reply.activity;
  assert.equal(entry.kind, 'joined');
  assert.equal(entry.actor.id, reply.participantId);
  assert.equal(entry.itemId, null);
});

test('welcome carries the live items and the current revision', async () => {
  const board = makeBoard(env.db, env.clock);
  const geometry = { x: 0, y: 0, ...GEOMETRY.standard };
  const item = createItem(env.db, {
    boardId: board.id,
    kind: 'note',
    authorId: board.creatorId,
    geometry,
    now: env.clock.t,
  });
  env.db.prepare('UPDATE boards SET revision = 7 WHERE id = ?').run(board.id);
  const { reply } = await teamJoin(board);
  assert.equal(reply.revision, 7);
  assert.deepEqual(reply.items, [toClient(item)]);
});

test('a rejoin logs nothing and broadcasts no activity', async () => {
  const board = makeBoard(env.db, env.clock);
  const watcher = await teamJoin(board, 'Watcher');
  const first = await teamJoin(board);
  const joined = await nextOfType(watcher.client, 'activity');
  assert.equal(joined.entry.kind, 'joined');
  assert.equal(joined.entry.actor.id, first.reply.participantId);
  assert.equal(activityRows(), 2);
  const { reply } = await hello(env.url, {
    boardId: board.id,
    participantToken: first.reply.participantToken,
  });
  assert.equal(reply.activity.length, 2);
  assert.equal(activityRows(), 2);
  assert.equal((await watcher.client.next()).type, 'team');
});

test('if logging the join fails, no participant row remains', async () => {
  const board = makeBoard(env.db, env.clock);
  const count = () => env.db.prepare('SELECT COUNT(*) AS n FROM participants').get().n;
  env.db.exec('DROP TABLE activity');
  const client = openClient(env.url);
  await client.opened;
  client.send({ type: 'hello', boardId: board.id, teamSecret: board.team, name: 'Bob' });
  assert.equal(await client.closed, 1011);
  assert.equal(count(), 1);
});

test('a join after a hold deadline, with no timer run, sees no hold', async () => {
  const board = makeBoard(env.db, env.clock);
  const holder = await teamJoin(board, 'Holder');
  holder.client.send({ type: 'hold', itemId: ITEM });
  const before = await teamJoin(board, 'Early');
  assert.deepEqual(before.reply.holds, [{ itemId: ITEM, by: holder.reply.participantId }]);
  env.clock.t += 10000;
  const after = await teamJoin(board, 'Late');
  assert.deepEqual(after.reply.holds, []);
  const released = await nextOfType(holder.client, 'released');
  assert.deepEqual(released, { type: 'released', itemId: ITEM, by: holder.reply.participantId });
});

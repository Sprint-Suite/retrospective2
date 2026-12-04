'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createItem, softDelete, wireItem } = require('../lib/items');
const { GEOMETRY } = require('../lib/geometry');
const {
  startServer,
  makeBoard,
  hello,
  openClient,
  teamJoin: joinTeam,
  nextOfType,
  joinBoard,
  seedItems,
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
  assert.deepEqual(reply.items, [wireItem(env.db, item)]);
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

test('welcome lists a deleted item under deleted and not under items', async () => {
  const board = makeBoard(env.db, env.clock);
  const [item] = seedItems(env, board, 1);
  softDelete(env.db, item, env.clock.t);
  const { reply } = await hello(env.url, {
    boardId: board.id,
    participantToken: board.creatorToken,
  });
  assert.deepEqual(reply.items, []);
  assert.deepEqual(
    reply.deleted.map((i) => i.id),
    [item.id],
  );
});

test('a member is not sent another participant deleted item; a facilitator is', async () => {
  const board = makeBoard(env.db, env.clock);
  const [theirs] = seedItems(env, board, 1, { deleted: true });
  const member = await joinBoard(env, board, { name: 'Mia' });
  const [mine] = seedItems(env, board, 1, { deleted: true, authorId: member.id });
  const rejoin = await hello(env.url, {
    boardId: board.id,
    participantToken: member.welcome.participantToken,
  });
  assert.deepEqual(
    rejoin.reply.deleted.map((i) => i.id),
    [mine.id],
  );
  const fac = await joinBoard(env, board, { as: 'facilitator', name: 'Fay' });
  assert.deepEqual(fac.welcome.deleted.map((i) => i.id).sort(), [theirs.id, mine.id].sort());
});

test('welcome.board is the board wire object', async () => {
  const board = makeBoard(env.db, env.clock);
  const { reply } = await teamJoin(board);
  assert.equal(typeof reply.board.serverNow, 'number');
  const { serverNow, ...rest } = reply.board;
  assert.equal(serverNow, env.clock.t);
  assert.deepEqual(rest, {
    id: board.id,
    name: reply.board.name,
    expiresAt: reply.board.expiresAt,
    locked: false,
    tidyUndo: false,
    linkGen: { team: 1, facilitator: 1 },
    timer: { state: 'idle', durationMs: 300000, endsAt: null, remainingMs: null },
  });
});

test('a welcomed action carries an empty owner and no links', async () => {
  const board = makeBoard(env.db, env.clock);
  const geometry = { x: 0, y: 0, ...GEOMETRY.standard };
  const { id } = createItem(env.db, {
    boardId: board.id,
    kind: 'action',
    authorId: board.creatorId,
    geometry,
    now: env.clock.t,
  });
  const { reply } = await teamJoin(board);
  const action = reply.items.find((item) => item.id === id);
  assert.equal(action.owner, '');
  assert.deepEqual(action.links, []);
});

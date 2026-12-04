'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const items = require('../lib/items');
const links = require('../lib/links');
const { getBoard } = require('../lib/boards');
const { logActivity } = require('../lib/activity');
const { LIMITS } = require('../lib/ws/limits');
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
  rawClient,
} = require('./helpers/wsHarness');

let env;
let afterDelete;
test.beforeEach(async () => {
  afterDelete = null;
  const real = createRoutes();
  env = await startServer({
    routes: {
      ...real,
      delete_board: (ctx, conn, msg) => {
        const { boardId } = conn.session;
        real.delete_board(ctx, conn, msg);
        afterDelete = {
          holds: ctx.holds.snapshot(boardId),
          edits: ctx.edits.snapshot(boardId),
          sockets: ctx.presence.boardSockets(boardId).length,
        };
      },
    },
  });
});
test.afterEach(() => env.stop());

// Notes, a linked action and activity, so every table has rows for the board.
function populate(board) {
  const [note, other] = seedItems(env, board, 2);
  const action = items.createItem(env.db, {
    boardId: board.id,
    kind: 'action',
    authorId: board.creatorId,
    geometry: { x: 1300, y: 10, w: 180, h: 130 },
    now: env.clock.t,
  });
  links.addLink(env.db, action, note, env.clock.t);
  logActivity(env.db, {
    boardId: board.id,
    actorId: board.creatorId,
    kind: 'created',
    item: action,
    now: env.clock.t,
  });
  return { note, other, action };
}

function rowCounts(boardId, actionId) {
  const count = (sql, arg) => env.db.prepare(sql).get(arg).n;
  return {
    boards: count('SELECT COUNT(*) AS n FROM boards WHERE id = ?', boardId),
    items: count('SELECT COUNT(*) AS n FROM items WHERE board_id = ?', boardId),
    links: count('SELECT COUNT(*) AS n FROM links WHERE action_id = ?', actionId),
    participants: count('SELECT COUNT(*) AS n FROM participants WHERE board_id = ?', boardId),
    activity: count('SELECT COUNT(*) AS n FROM activity WHERE board_id = ?', boardId),
  };
}

test('a member is refused forbidden and a wrong-case name name_mismatch', async () => {
  const board = makeBoard(env.db, env.clock, 'Retro');
  const a = await joinBoard(env, board, { as: 'facilitator', name: 'Ann' });
  const m = await joinBoard(env, board, { name: 'Mo' });
  await refusedWith(m, { type: 'delete_board', confirmName: 'Retro' }, 'forbidden');
  await refusedWith(a, { type: 'delete_board', confirmName: 'retro' }, 'name_mismatch');
  await refusedWith(a, { type: 'delete_board', confirmName: 'Retr' }, 'name_mismatch');
  assert.notEqual(getBoard(env.db, board.id), null);
});

async function busyRoom(board) {
  const a = await joinBoard(env, board, { as: 'facilitator', name: 'Ann' });
  const editor = await joinBoard(env, board, { name: 'Ed' });
  const dragger = await joinBoard(env, board, { name: 'Di' });
  const [note, other] = seedItems(env, board, 2, { authorId: editor.id });
  editor.send({ type: 'edit_start', itemId: note.id });
  await nextOfType(editor, 'editing');
  dragger.send({ type: 'hold', itemId: other.id });
  await nextOfType(dragger, 'held');
  dragger.send({ type: 'drag', itemId: other.id, x: 40, y: 40, w: 180, h: 130 });
  await Promise.all([sync(dragger), sync(a)]);
  return [a, editor, dragger];
}

test('delete removes every row of the board, ends its leases and closes every socket', async () => {
  const board = makeBoard(env.db, env.clock, 'Retro');
  const other = makeBoard(env.db, env.clock, 'Other');
  const kept = populate(other);
  const keptBefore = rowCounts(other.id, kept.action.id);
  const { action } = populate(board);
  const sockets = await busyRoom(board);
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM links').get().n, 2);
  sockets[0].send({ type: 'delete_board', ref: 'd1', confirmName: 'Retro ' });
  for (const client of sockets) {
    assert.deepEqual((await collectUntil(client, 'error')).at(-1), {
      type: 'error',
      code: 'deleted',
    });
    assert.equal(await client.closed, 1000);
  }
  assert.deepEqual(afterDelete, { holds: [], edits: [], sockets: 3 });
  assert.deepEqual(rowCounts(board.id, action.id), {
    boards: 0,
    items: 0,
    links: 0,
    participants: 0,
    activity: 0,
  });
  assert.deepEqual(rowCounts(other.id, kept.action.id), keptBefore);
  const back = await hello(env.url, { boardId: board.id, teamSecret: board.team, name: 'Z' });
  assert.deepEqual(back.reply, { type: 'error', code: 'invalid' });
  assert.ok(env.logs().includes('"code":"board_deleted"'));
  assert.equal(env.logs().includes('Retro'), false);
});

test(
  'a peer that never answers the close frame is terminated within terminateFallbackMs',
  { timeout: 5000 },
  async () => {
    const board = makeBoard(env.db, env.clock, 'Retro');
    const a = await joinBoard(env, board, { as: 'facilitator', name: 'Ann' });
    const raw = rawClient(env.url);
    raw.socket.on('error', () => {});
    await raw.upgraded;
    raw.sendText(
      JSON.stringify({ type: 'hello', boardId: board.id, teamSecret: board.team, name: 'Q' }),
    );
    await raw.until('welcome');
    const started = Date.now();
    a.send({ type: 'delete_board', confirmName: 'Retro' });
    await raw.closed;
    assert.ok(Date.now() - started <= LIMITS.terminateFallbackMs + 250);
    assert.equal(await a.closed, 1000);
  },
);

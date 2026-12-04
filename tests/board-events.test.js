'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boardWire, broadcastBoard } = require('../lib/ws/boardEvents');
const { startServer, makeBoard, joinBoard, nextOfType } = require('./helpers/wsHarness');

const ROW = {
  id: 'b',
  name: 'N',
  expires_at: 9,
  locked: 1,
  tidy_undo: '[]',
  team_gen: 3,
  facilitator_gen: 2,
  timer_duration_ms: 60000,
  timer_ends_at: null,
  timer_remaining_ms: null,
};

test('boardWire reports running, paused and idle timers', () => {
  const running = boardWire({ ...ROW, timer_ends_at: 500 }, 100);
  assert.deepEqual(running.timer, {
    state: 'running',
    durationMs: 60000,
    endsAt: 500,
    remainingMs: null,
  });
  const paused = boardWire({ ...ROW, timer_remaining_ms: 4000 }, 100);
  assert.equal(paused.timer.state, 'paused');
  assert.equal(paused.timer.remainingMs, 4000);
  assert.equal(boardWire(ROW, 100).timer.state, 'idle');
});

test('boardWire carries the lock, undo flag and link generations', () => {
  const wire = boardWire(ROW, 100);
  assert.equal(wire.locked, true);
  assert.equal(wire.tidyUndo, true);
  assert.deepEqual(wire.linkGen, { team: 3, facilitator: 2 });
  assert.equal(wire.serverNow, 100);
});

test('broadcastBoard sends the current board row to every socket on it', async () => {
  const env = await startServer({
    routes: { hold: (ctx, conn) => broadcastBoard(ctx, conn.session.boardId) },
  });
  try {
    const board = makeBoard(env.db, env.clock);
    const a = await joinBoard(env, board, { name: 'Ann' });
    env.db.prepare('UPDATE boards SET team_gen = 5 WHERE id = ?').run(board.id);
    a.send({ type: 'hold', itemId: 'A'.repeat(22) });
    const event = await nextOfType(a, 'board');
    assert.equal(event.board.linkGen.team, 5);
  } finally {
    await env.stop();
  }
});

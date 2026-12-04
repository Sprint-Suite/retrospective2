'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { listActivity } = require('../lib/activity');
const {
  startServer,
  makeBoard,
  joinBoard,
  nextOfType,
  collectUntil,
} = require('./helpers/wsHarness');

let env;
test.beforeEach(async () => {
  env = await startServer();
});
test.afterEach(() => env.stop());

const kinds = (board) => listActivity(env.db, board.id).map((e) => e.kind);

async function room() {
  const board = makeBoard(env.db, env.clock);
  const f = await joinBoard(env, board, { as: 'facilitator', name: 'Fay' });
  const m = await joinBoard(env, board, { name: 'Mo' });
  return { board, f, m };
}

test('start broadcasts board then timer_started; the requester gets ref on the board', async () => {
  const { f, m } = await room();
  f.send({ type: 'timer', action: 'start', ref: 'k1' });
  const seen = await collectUntil(m, 'activity');
  assert.deepEqual(
    seen.map((e) => e.type),
    ['board', 'activity'],
  );
  assert.equal(seen[0].board.timer.state, 'running');
  assert.equal(seen[0].board.timer.endsAt, env.clock.t + 300_000);
  assert.equal(seen[1].entry.kind, 'timer_started');
  assert.equal((await nextOfType(f, 'board')).ref, 'k1');
});

test('a member timer is forbidden and changes nothing', async () => {
  const { board, m } = await room();
  m.send({ type: 'timer', action: 'start', ref: 'k1' });
  assert.deepEqual(await nextOfType(m, 'refused'), {
    type: 'refused',
    code: 'forbidden',
    ref: 'k1',
  });
  assert.equal(
    env.db.prepare('SELECT timer_ends_at e FROM boards WHERE id=?').get(board.id).e,
    null,
  );
});

test('a step that changes nothing sends and logs nothing', async () => {
  const { board, f } = await room();
  f.send({ type: 'timer', action: 'pause' });
  f.send({ type: 'timer', action: 'add_minute', ref: 'k2' });
  const b = await nextOfType(f, 'board');
  assert.equal(b.ref, 'k2');
  assert.equal(b.board.timer.durationMs, 360_000);
  assert.deepEqual(
    kinds(board).filter((k) => k.startsWith('timer')),
    [],
  );
});

test('pause then reset log their kinds; set goes idle with the new duration', async () => {
  const { board, f } = await room();
  f.send({ type: 'timer', action: 'start' });
  await nextOfType(f, 'board');
  assert.equal((await nextOfType(f, 'activity')).entry.kind, 'timer_started');
  f.send({ type: 'timer', action: 'pause' });
  assert.equal((await nextOfType(f, 'board')).board.timer.state, 'paused');
  assert.equal((await nextOfType(f, 'activity')).entry.kind, 'timer_paused');
  f.send({ type: 'timer', action: 'set', durationMs: 20_000 });
  const { timer } = (await nextOfType(f, 'board')).board;
  assert.deepEqual(timer, { state: 'idle', durationMs: 20_000, endsAt: null, remainingMs: null });
  assert.deepEqual(
    kinds(board).filter((k) => k.startsWith('timer')),
    ['timer_started', 'timer_paused'],
  );
});

test('a late joiner sees the same endsAt as the starter', async () => {
  const { board, f } = await room();
  f.send({ type: 'timer', action: 'start' });
  const { board: seen } = await nextOfType(f, 'board');
  const late = await joinBoard(env, board, { name: 'Late' });
  assert.equal(late.welcome.board.timer.endsAt, seen.timer.endsAt);
});

for (const bad of [
  { action: 'set', durationMs: 9_000 },
  { action: 'set', durationMs: 3_601_000 },
  { action: 'set', durationMs: 10_500 },
  { action: 'set' },
  { action: 'start', durationMs: 20_000 },
  { action: 'nope' },
]) {
  test(`timer ${JSON.stringify(bad)} closes the socket bad_message`, async () => {
    const { f } = await room();
    f.send({ type: 'timer', ...bad });
    assert.deepEqual(await nextOfType(f, 'error'), { type: 'error', code: 'bad_message' });
  });
}

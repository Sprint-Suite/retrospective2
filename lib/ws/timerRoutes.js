'use strict';
const boards = require('../boards');
const { timerStep } = require('../timer');
const { broadcastBoard } = require('./boardEvents');
const { mutate } = require('./mutate');
const { log, activity, publish, requireFacilitator } = require('./routeKit');

const timerOf = (board) => ({
  durationMs: board.timer_duration_ms,
  endsAt: board.timer_ends_at,
  remainingMs: board.timer_remaining_ms,
});

function saveTimer(db, boardId, timer) {
  db.prepare(
    'UPDATE boards SET timer_duration_ms = ?, timer_ends_at = ?, timer_remaining_ms = ? WHERE id = ?',
  ).run(timer.durationMs, timer.endsAt, timer.remainingMs, boardId);
}

function onTimer(ctx, conn, msg) {
  if (!requireFacilitator(conn, msg)) return undefined;
  const { boardId } = conn.session;
  const step = timerStep(timerOf(boards.getBoard(ctx.db, boardId)), msg, ctx.now());
  if (step === null) return undefined;
  const { result } = mutate(ctx, boardId, () => {
    saveTimer(ctx.db, boardId, step.timer);
    return step.log === null ? [] : [log(ctx, conn, { kind: step.log })];
  });
  broadcastBoard(ctx, boardId, { ref: msg.ref, origin: conn.ws });
  return publish(ctx, conn, undefined, activity(result));
}

module.exports = { timerRoutes: { timer: onTimer } };

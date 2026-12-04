'use strict';

const MAX_MS = 3_600_000;
const MINUTE_MS = 60_000;

const idleOf = (timer, over = {}) => ({ ...timer, endsAt: null, remainingMs: null, ...over });
const run = (timer, endsAt) => ({
  timer: idleOf(timer, { endsAt }),
  log: 'timer_started',
});
const change = (timer, log = null) => ({ timer, log });

const reset = (timer) => change(idleOf(timer), 'timer_reset');
const set = (timer, msg) => change(idleOf(timer, { durationMs: msg.durationMs }));
const pause = (timer, _msg, now) =>
  change(idleOf(timer, { remainingMs: timer.endsAt - now }), 'timer_paused');
const grow = (timer, over) => change({ ...timer, ...over });

const IDLE = {
  start: (timer, _msg, now) => run(timer, now + timer.durationMs),
  add_minute: (timer) =>
    grow(timer, { durationMs: Math.min(timer.durationMs + MINUTE_MS, MAX_MS) }),
  set,
};
const RUNNING = {
  pause,
  reset,
  add_minute: (timer, _msg, now) =>
    grow(timer, { endsAt: Math.min(timer.endsAt + MINUTE_MS, now + MAX_MS) }),
  set,
};
const ENDED = {
  start: (timer, _msg, now) => run(timer, now + timer.durationMs),
  reset,
  add_minute: (timer, _msg, now) => grow(timer, { endsAt: now + MINUTE_MS }),
  set,
};
const PAUSED = {
  start: (timer, _msg, now) => run(timer, now + timer.remainingMs),
  reset,
  add_minute: (timer) =>
    grow(timer, { remainingMs: Math.min(timer.remainingMs + MINUTE_MS, MAX_MS) }),
  set,
};

function stateOf(timer, now) {
  if (timer.remainingMs !== null) return PAUSED;
  if (timer.endsAt === null) return IDLE;
  return timer.endsAt > now ? RUNNING : ENDED;
}

const same = (a, b) =>
  a.durationMs === b.durationMs && a.endsAt === b.endsAt && a.remainingMs === b.remainingMs;

// Next timer and the activity kind to log, or null when the action changes nothing.
// A running timer is one with endsAt > now; endsAt <= now is ended.
function timerStep(timer, msg, now) {
  const handler = stateOf(timer, now)[msg.action];
  const next = handler?.(timer, msg, now) ?? null;
  return next === null || (next.log === null && same(next.timer, timer)) ? null : next;
}

module.exports = { timerStep, MAX_MS };

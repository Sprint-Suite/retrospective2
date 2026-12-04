'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { timerStep } = require('../lib/timer');

const NOW = 1_000_000;
const D = 300_000;
const CAP = 3_600_000;
const idle = { durationMs: D, endsAt: null, remainingMs: null };
const running = { durationMs: D, endsAt: NOW + 90_000, remainingMs: null };
const ended = { durationMs: D, endsAt: NOW - 1, remainingMs: null };
const endedNow = { durationMs: D, endsAt: NOW, remainingMs: null };
const paused = { durationMs: D, endsAt: null, remainingMs: 42_000 };
const step = (timer, action, durationMs) =>
  timerStep(timer, { type: 'timer', action, ...(durationMs && { durationMs }) }, NOW);

const t = (over) => ({ durationMs: D, endsAt: null, remainingMs: null, ...over });

const CELLS = [
  ['idle', idle, 'start', undefined, { timer: t({ endsAt: NOW + D }), log: 'timer_started' }],
  ['idle', idle, 'pause', undefined, null],
  ['idle', idle, 'reset', undefined, null],
  ['idle', idle, 'add_minute', undefined, { timer: t({ durationMs: D + 60_000 }), log: null }],
  ['idle', idle, 'set', 20_000, { timer: t({ durationMs: 20_000 }), log: null }],
  ['running', running, 'start', undefined, null],
  [
    'running',
    running,
    'pause',
    undefined,
    { timer: t({ remainingMs: 90_000 }), log: 'timer_paused' },
  ],
  ['running', running, 'reset', undefined, { timer: t({}), log: 'timer_reset' }],
  ['running', running, 'add_minute', undefined, { timer: t({ endsAt: NOW + 150_000 }), log: null }],
  ['running', running, 'set', 20_000, { timer: t({ durationMs: 20_000 }), log: null }],
  ['ended', ended, 'start', undefined, { timer: t({ endsAt: NOW + D }), log: 'timer_started' }],
  ['ended', endedNow, 'start', undefined, { timer: t({ endsAt: NOW + D }), log: 'timer_started' }],
  ['ended', ended, 'pause', undefined, null],
  ['ended', ended, 'reset', undefined, { timer: t({}), log: 'timer_reset' }],
  ['ended', ended, 'add_minute', undefined, { timer: t({ endsAt: NOW + 60_000 }), log: null }],
  ['ended', ended, 'set', 20_000, { timer: t({ durationMs: 20_000 }), log: null }],
  [
    'paused',
    paused,
    'start',
    undefined,
    { timer: t({ endsAt: NOW + 42_000 }), log: 'timer_started' },
  ],
  ['paused', paused, 'pause', undefined, null],
  ['paused', paused, 'reset', undefined, { timer: t({}), log: 'timer_reset' }],
  ['paused', paused, 'add_minute', undefined, { timer: t({ remainingMs: 102_000 }), log: null }],
  ['paused', paused, 'set', 20_000, { timer: t({ durationMs: 20_000 }), log: null }],
];

for (const [state, timer, action, durationMs, expected] of CELLS) {
  test(`${state} + ${action}`, () => {
    assert.deepEqual(step(timer, action, durationMs), expected);
  });
}

test('add_minute caps idle duration at 60 minutes', () => {
  const full = t({ durationMs: CAP - 30_000 });
  assert.deepEqual(step(full, 'add_minute'), { timer: t({ durationMs: CAP }), log: null });
});

test('add_minute caps a running timer at 60 minutes from now', () => {
  const near = t({ durationMs: CAP, endsAt: NOW + CAP - 10_000 });
  assert.equal(step(near, 'add_minute').timer.endsAt, NOW + CAP);
});

test('add_minute caps a paused timer at 60 minutes', () => {
  const near = t({ remainingMs: CAP - 10_000 });
  assert.equal(step(near, 'add_minute').timer.remainingMs, CAP);
});

test('add_minute with nothing left to add changes nothing', () => {
  assert.equal(step(t({ durationMs: CAP }), 'add_minute'), null);
});

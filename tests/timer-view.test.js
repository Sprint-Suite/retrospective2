'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const SERVER_NOW = 1_000_000;
const OFFSET = 90_000;
const LOCAL_NOW = SERVER_NOW - OFFSET;
const running = (endsAt) => ({ state: 'running', durationMs: 300_000, endsAt, remainingMs: null });

let mod;
test.before(async () => {
  mod = await import('../public/js/model/timer.js');
});

test('remainingMs with a +90 s clock offset matches the server view', () => {
  const timer = running(SERVER_NOW + 120_000);
  assert.equal(mod.remainingMs(timer, LOCAL_NOW, OFFSET), 120_000);
  assert.equal(mod.remainingMs(timer, LOCAL_NOW + 1000, OFFSET), 119_000);
});

test('remainingMs is the stored remainder when paused and the duration when idle', () => {
  const paused = { state: 'paused', durationMs: 300_000, endsAt: null, remainingMs: 42_000 };
  const idle = { state: 'idle', durationMs: 300_000, endsAt: null, remainingMs: null };
  assert.equal(mod.remainingMs(paused, LOCAL_NOW, OFFSET), 42_000);
  assert.equal(mod.remainingMs(idle, LOCAL_NOW, OFFSET), 300_000);
});

test('formatClock pads minutes and seconds and never goes negative', () => {
  assert.equal(mod.formatClock(61_000), '01:01');
  assert.equal(mod.formatClock(-5), '00:00');
  assert.equal(mod.formatClock(0), '00:00');
  assert.equal(mod.formatClock(300_000), '05:00');
  assert.equal(mod.formatClock(3_600_000), '60:00');
  assert.equal(mod.formatClock(59_001), '01:00');
});

test('timerPhase reports done once a running timer passes endsAt', () => {
  const timer = running(SERVER_NOW + 1000);
  assert.equal(mod.timerPhase(timer, LOCAL_NOW, OFFSET), 'running');
  assert.equal(mod.timerPhase(timer, LOCAL_NOW + 1000, OFFSET), 'done');
  assert.equal(mod.timerPhase({ ...timer, state: 'paused' }, LOCAL_NOW, OFFSET), 'paused');
  assert.equal(mod.timerPhase({ ...timer, state: 'idle' }, LOCAL_NOW, OFFSET), 'idle');
});

test('shouldChime only for running to done', () => {
  const phases = ['idle', 'running', 'paused', 'done', null];
  for (const prev of phases) {
    for (const next of phases) {
      assert.equal(mod.shouldChime(prev, next), prev === 'running' && next === 'done');
    }
  }
});

test('a welcome whose timer already ended gives phase done and no chime', () => {
  const ended = running(SERVER_NOW - 5000);
  const phase = mod.timerPhase(ended, LOCAL_NOW, OFFSET);
  assert.equal(phase, 'done');
  assert.equal(mod.shouldChime(null, phase), false);
});

test('parseClock accepts MM:SS and M:SS from 0:10 to 60:00, else null', () => {
  assert.equal(mod.parseClock('05:00'), 300_000);
  assert.equal(mod.parseClock('5:00'), 300_000);
  assert.equal(mod.parseClock(' 0:10 '), 10_000);
  assert.equal(mod.parseClock('60:00'), 3_600_000);
  for (const bad of ['0:09', '60:01', '5', '5:60', '05:0', 'abc', '', '123:00', '-1:00']) {
    assert.equal(mod.parseClock(bad), null, bad);
  }
});

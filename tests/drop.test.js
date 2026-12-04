'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let dropOutcome;
test.before(async () => {
  ({ dropOutcome } = await import('../public/js/model/drop.js'));
});

const note = (id, x, y = 100) => ({ id, kind: 'note', x, y, w: 180, h: 130, links: [] });
const action = (id, x, y = 100) => ({ id, kind: 'action', x, y, w: 180, h: 130, links: [] });
const stateOf = (...items) => ({ items: Object.fromEntries(items.map((i) => [i.id, i])) });
const at = (x, y) => ({ x, y, w: 180, h: 130 });

test('a note dropped with its centre inside an action links to it', () => {
  const state = stateOf(note('n', 20), action('a', 1220, 300));
  assert.deepEqual(dropOutcome(state, 'n', at(1240, 320)), { kind: 'link', actionId: 'a' });
});

test('a note dropped on an action sitting in the Keep column still links', () => {
  const state = stateOf(note('n', 220, 400), action('a', 20, 100));
  assert.deepEqual(dropOutcome(state, 'n', at(40, 120)), { kind: 'link', actionId: 'a' });
});

test('a note moved from Keep into empty Actions space makes an action', () => {
  const state = stateOf(note('n', 20), action('a', 1220, 100));
  assert.deepEqual(dropOutcome(state, 'n', at(1220, 600)), { kind: 'to_actions' });
});

test('a note already in Actions moved within it just moves', () => {
  const state = stateOf(note('n', 1220), action('a', 1220, 400));
  assert.deepEqual(dropOutcome(state, 'n', at(1300, 900)), { kind: 'move' });
});

test('an action dropped on another action just moves', () => {
  const state = stateOf(action('a', 1220), action('b', 1220, 400));
  assert.deepEqual(dropOutcome(state, 'a', at(1220, 400)), { kind: 'move' });
});

test('a note moved within Keep just moves, and an unknown item moves', () => {
  const state = stateOf(note('n', 20));
  assert.deepEqual(dropOutcome(state, 'n', at(200, 500)), { kind: 'move' });
  assert.deepEqual(dropOutcome(state, 'gone', at(1300, 500)), { kind: 'move' });
});

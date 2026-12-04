'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let changedIds;
test.before(async () => {
  ({ changedIds } = await import('../public/js/model/diff.js'));
});

const item = (id) => ({ id, text: '' });
const base = () => ({
  items: { a: item('a'), b: item('b') },
  holds: {},
  edits: {},
  drags: {},
  team: [],
});
const none = { added: [], changed: [], removed: [] };

test('an unchanged state yields three empty lists', () => {
  const s = base();
  assert.deepEqual(changedIds(s, s), none);
});

test('a dragging event marks only its id', () => {
  const prev = base();
  const next = { ...prev, drags: { a: { x: 1, y: 2, w: 180, h: 130 } } };
  assert.deepEqual(changedIds(prev, next), { ...none, changed: ['a'] });
});

test('held marks only its id', () => {
  const prev = base();
  assert.deepEqual(changedIds(prev, { ...prev, holds: { b: 'ann' } }), { ...none, changed: ['b'] });
});

test('added and removed items are reported', () => {
  const prev = base();
  const items = { b: prev.items.b, c: item('c') };
  assert.deepEqual(changedIds(prev, { ...prev, items }), {
    added: ['c'],
    changed: [],
    removed: ['a'],
  });
});

test('a new team reference marks every live id changed', () => {
  const prev = base();
  assert.deepEqual(changedIds(prev, { ...prev, team: [] }), { ...none, changed: ['a', 'b'] });
});

test('no previous state means everything is added', () => {
  assert.deepEqual(changedIds(null, base()), { ...none, added: ['a', 'b'] });
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let slot;
test.before(async () => {
  slot = await import('../public/js/model/slot.js');
});

const at = (x, y) => ({ x, y, w: 180, h: 130 });

test('an empty column offers its first slot', () => {
  assert.deepEqual(slot.columnSlot([], 2), at(813, 72));
});

test('an occupied first slot gives the second across', () => {
  assert.deepEqual(slot.columnSlot([at(813, 72)], 2), at(1007, 72));
});

test('two filled slots give the next row', () => {
  assert.deepEqual(slot.columnSlot([at(813, 72), at(1007, 72)], 2), at(813, 218));
});

test('items in other columns do not occupy the slot', () => {
  assert.deepEqual(slot.columnSlot([at(13, 72)], 2), at(813, 72));
});

test('a full column gives a place below its lowest item', () => {
  const full = [];
  for (let i = 0; i < 330; i++) full.push(at(813 + (i % 2) * 194, 72 + Math.floor(i / 2) * 146));
  const got = slot.columnSlot([...full, at(813, 23900)], 2);
  assert.equal(got.x, 813);
  assert.equal(got.y, Math.min(Math.max(...full.map((i) => i.y + 130), 24030) + 16, 24000 - 130));
});

test('a full column near the bottom is clamped to the board', () => {
  const full = [];
  for (let i = 0; i < 330; i++) full.push(at(13 + (i % 2) * 194, 72 + Math.floor(i / 2) * 146));
  assert.equal(slot.columnSlot(full, 0).y, 24000 - 130);
});

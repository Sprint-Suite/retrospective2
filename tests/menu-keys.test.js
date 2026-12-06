'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let m;
test.before(async () => {
  m = await import('../public/js/model/menu-keys.js');
});

test('ArrowDown and ArrowUp wrap at the ends', () => {
  assert.equal(m.menuTarget('ArrowDown', 2, 3), 0);
  assert.equal(m.menuTarget('ArrowUp', 0, 3), 2);
});

test('with no item focused, ArrowDown goes to the first and ArrowUp to the last', () => {
  assert.equal(m.menuTarget('ArrowDown', -1, 3), 0);
  assert.equal(m.menuTarget('ArrowUp', -1, 3), 2);
});

test('Home and End go to the ends', () => {
  assert.equal(m.menuTarget('Home', 1, 3), 0);
  assert.equal(m.menuTarget('End', 0, 3), 2);
});

test('other keys and empty menus give null', () => {
  assert.equal(m.menuTarget('a', 0, 3), null);
  assert.equal(m.menuTarget('ArrowDown', 0, 0), null);
});

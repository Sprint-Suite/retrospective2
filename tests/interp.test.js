'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let approach;
test.before(async () => {
  ({ approach } = await import('../public/js/model/interp.js'));
});

const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('one tau covers about 63% of the gap on every field', () => {
  const out = approach({ x: 0, y: 100, w: 180, h: 130 }, { x: 100, y: 0, w: 280, h: 30 }, 60);
  near(out.x, 63.2, 0.1);
  near(out.y, 36.8, 0.1);
  near(out.w, 243.2, 0.1);
  near(out.h, 66.8, 0.1);
});

test('the time constant is a parameter', () => {
  near(approach({ x: 0 }, { x: 100 }, 30, 30).x, 63.2, 0.1);
});

test('within half a unit it snaps to the target', () => {
  assert.deepEqual(approach({ x: 99.6, y: 0 }, { x: 100, y: 0.4 }, 1), { x: 100, y: 0.4 });
});

test('no elapsed time leaves the geometry where it was', () => {
  assert.deepEqual(approach({ x: 10 }, { x: 100 }, 0), { x: 10 });
});

test('a zero time constant follows the target exactly, even with no elapsed time', () => {
  assert.deepEqual(approach({ x: 0, y: 0 }, { x: 600, y: 300 }, 0, 0), { x: 600, y: 300 });
});

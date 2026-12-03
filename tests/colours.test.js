'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pickColour, PALETTE } = require('../lib/colours');
const { contrastRatio } = require('../lib/contrast');

test('first 16 picks are distinct', () => {
  const used = [];
  for (let i = 0; i < 16; i += 1) used.push(pickColour(used));
  assert.equal(new Set(used).size, 16);
});

test('17th pick is the least-used colour', () => {
  const used = PALETTE.slice();
  used.push(PALETTE[0]);
  assert.equal(pickColour(used), PALETTE[1]);
});

test('every palette colour has contrast >= 3 against note text', () => {
  assert.equal(PALETTE.length, 16);
  for (const c of PALETTE) {
    assert.ok(contrastRatio('#1f2433', c) >= 3, c);
  }
});

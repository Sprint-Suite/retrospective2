'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let z;
test.before(async () => {
  z = await import('../public/js/model/zoom-label.js');
});

test('zoomLabel shows zoom as a whole percentage', () => {
  assert.equal(z.zoomLabel(1), '100%');
  assert.equal(z.zoomLabel(1.2), '120%');
  assert.equal(z.zoomLabel(0.5), '50%');
  assert.equal(z.zoomLabel(1 / 1.2), '83%');
});

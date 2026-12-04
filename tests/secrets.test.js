'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const { newSecret, hashSecret, matchesHash } = require('../lib/secrets');

test('newSecret is 43 url-safe chars and unique', () => {
  const seen = new Set();
  for (let i = 0; i < 1000; i += 1) {
    const s = newSecret();
    assert.match(s, /^[A-Za-z0-9_-]{43}$/);
    seen.add(s);
  }
  assert.equal(seen.size, 1000);
});

test('hashSecret is SHA-256 hex', () => {
  assert.equal(hashSecret('abc'), nodeCrypto.createHash('sha256').update('abc').digest('hex'));
});

test('matchesHash accepts only the right secret', () => {
  const secret = newSecret();
  const hash = hashSecret(secret);
  assert.equal(matchesHash(secret, hash), true);
  assert.equal(matchesHash(newSecret(), hash), false);
  assert.equal(matchesHash(undefined, hash), false);
  assert.equal(matchesHash('', hash), false);
  assert.equal(matchesHash('x'.repeat(1000), hash), false);
  assert.equal(matchesHash(secret, undefined), false);
  assert.equal(matchesHash(secret, 'short'), false);
});

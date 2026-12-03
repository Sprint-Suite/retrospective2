'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const { newSecret, hashSecret, matchesHash, signToken, verifyToken } = require('../lib/secrets');

const key = nodeCrypto.randomBytes(32);
const NOW = 1_000_000;
const claims = { boardId: 'b1', participantId: 'p1', purpose: 'export', exp: NOW + 60_000 };
const opts = { purpose: 'export', now: NOW };

function reencode(token, mutate) {
  const [payload, mac] = token.split('.');
  const body = JSON.parse(Buffer.from(payload, 'base64url').toString());
  mutate(body);
  return `${Buffer.from(JSON.stringify(body)).toString('base64url')}.${mac}`;
}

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

test('verifyToken returns claims for a valid token', () => {
  assert.deepEqual(verifyToken(key, signToken(key, claims), opts), claims);
});

test('verifyToken rejects tampered payload and mac', () => {
  const token = signToken(key, claims);
  assert.equal(
    verifyToken(
      key,
      reencode(token, (b) => (b.participantId = 'p2')),
      opts,
    ),
    null,
  );
  const [payload, mac] = token.split('.');
  const flipped = (mac[0] === 'A' ? 'B' : 'A') + mac.slice(1);
  assert.equal(verifyToken(key, `${payload}.${flipped}`, opts), null);
});

test('verifyToken rejects wrong purpose, expiry and wrong key', () => {
  const token = signToken(key, claims);
  assert.equal(verifyToken(key, token, { purpose: 'delete', now: NOW }), null);
  assert.equal(verifyToken(key, token, { purpose: 'export', now: claims.exp }), null);
  assert.equal(verifyToken(key, token, { purpose: 'export', now: claims.exp + 1 }), null);
  assert.equal(verifyToken(nodeCrypto.randomBytes(32), token, opts), null);
});

test('verifyToken rejects claims missing a field', () => {
  const partial = { boardId: 'b1', participantId: 'p1', purpose: 'export' };
  assert.equal(verifyToken(key, signToken(key, partial), opts), null);
});

test('verifyToken never throws on malformed input', () => {
  const good = signToken(key, claims);
  const [payload] = good.split('.');
  const notJson = Buffer.from('not json').toString('base64url');
  const badMac = nodeCrypto.createHmac('sha256', key).update(notJson).digest('base64url');
  const inputs = [
    undefined,
    null,
    42,
    {},
    '',
    'nodot',
    '.',
    'a.b.c',
    '!!!.???',
    `${payload}.`,
    `${payload}.AAAA`,
    `${notJson}.${badMac}`,
  ];
  for (const input of inputs) {
    assert.equal(verifyToken(key, input, opts), null);
  }
});

test('verifyToken rejects non-canonical spellings of a valid mac', () => {
  const token = signToken(key, claims);
  const [payload, mac] = token.split('.');
  const variants = [`${mac}=`, `${mac}==`, `${mac.slice(0, 10)}!${mac.slice(10)}`, ` ${mac}`];
  for (const variant of variants) {
    assert.equal(verifyToken(key, `${payload}.${variant}`, opts), null, variant);
  }
});

test('verifyToken without an options object returns null', () => {
  assert.equal(verifyToken(key, signToken(key, claims)), null);
});

test('verifyToken rejects a null exp', () => {
  assert.equal(verifyToken(key, signToken(key, { ...claims, exp: null }), opts), null);
});

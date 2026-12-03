'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimiter } = require('../lib/rateLimit');
const { clientAddress, rateLimitKey } = require('../lib/clientAddress');

function clock(start = 1000) {
  const state = { t: start };
  return { now: () => state.t, advance: (ms) => (state.t += ms) };
}

test('allows up to the limit then refuses', () => {
  const limiter = createRateLimiter({ limit: 3, windowMs: 1000, now: clock().now });
  assert.deepEqual(
    [1, 2, 3, 4].map(() => limiter.hit('a')),
    [true, true, true, false],
  );
  assert.equal(limiter.hit('b'), true);
});

test('window expiry restores the allowance', () => {
  const c = clock();
  const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: c.now });
  assert.equal(limiter.hit('a'), true);
  assert.equal(limiter.hit('a'), false);
  c.advance(1000);
  assert.equal(limiter.hit('a'), true);
});

test('prune drops expired keys only', () => {
  const c = clock();
  const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: c.now });
  limiter.hit('old');
  c.advance(600);
  limiter.hit('new');
  c.advance(500);
  limiter.prune();
  assert.equal(limiter.size(), 1);
});

test('at maxKeys a new key is refused and existing keys keep counting', () => {
  const limiter = createRateLimiter({ limit: 10, windowMs: 1000, maxKeys: 2, now: clock().now });
  for (let i = 0; i < 10; i++) assert.equal(limiter.hit('a'), true);
  limiter.hit('b');
  assert.equal(limiter.size(), 2);
  assert.equal(limiter.hit('c'), false);
  assert.equal(limiter.size(), 2);
  assert.equal(limiter.hit('a'), false);
});

test('a full limiter admits a new key once an expired entry is pruned', () => {
  const c = clock();
  const limiter = createRateLimiter({ limit: 1, windowMs: 1000, maxKeys: 1, now: c.now });
  limiter.hit('a');
  assert.equal(limiter.hit('b'), false);
  c.advance(1000);
  limiter.prune();
  assert.equal(limiter.hit('b'), true);
});

function req(remoteAddress, headers = {}) {
  return { socket: { remoteAddress }, headers };
}

test('clientAddress uses X-Real-IP only from a loopback peer', () => {
  assert.equal(clientAddress(req('127.0.0.1', { 'x-real-ip': '203.0.113.5' })), '203.0.113.5');
  assert.equal(clientAddress(req('::1', { 'x-real-ip': '203.0.113.5' })), '203.0.113.5');
  assert.equal(
    clientAddress(req('::ffff:127.0.0.1', { 'x-real-ip': '203.0.113.5' })),
    '203.0.113.5',
  );
});

test('clientAddress ignores X-Real-IP and X-Forwarded-For from other peers', () => {
  const headers = { 'x-real-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' };
  assert.equal(clientAddress(req('198.51.100.7', headers)), '198.51.100.7');
});

test('clientAddress ignores a loopback peer X-Forwarded-For and a malformed X-Real-IP', () => {
  assert.equal(clientAddress(req('127.0.0.1', { 'x-forwarded-for': '2.2.2.2' })), '127.0.0.1');
  assert.equal(clientAddress(req('127.0.0.1', { 'x-real-ip': 'not an ip' })), '127.0.0.1');
});

test('rateLimitKey groups IPv6 by /64 and leaves IPv4 alone', () => {
  const a = rateLimitKey('2001:db8:1:2:aaaa::1');
  assert.equal(a, rateLimitKey('2001:db8:1:2:bbbb:cccc:dddd:eeee'));
  assert.equal(a, rateLimitKey('2001:0db8:0001:0002::'));
  assert.notEqual(a, rateLimitKey('2001:db8:1:3::1'));
  assert.equal(rateLimitKey('::1'), rateLimitKey('::2'));
  assert.equal(rateLimitKey('203.0.113.5'), '203.0.113.5');
  assert.equal(rateLimitKey('::ffff:203.0.113.5'), '203.0.113.5');
  assert.equal(rateLimitKey('::ffff:cb00:7105'), '203.0.113.5');
});

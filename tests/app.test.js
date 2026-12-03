'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { Writable } = require('node:stream');
const { createLogger } = require('../lib/logger.js');
const { createApp } = require('../lib/app.js');

function buildApp() {
  const sink = new Writable({
    write(_c, _e, cb) {
      cb();
    },
  });
  return createApp({ logger: createLogger({ stream: sink }) });
}

test('GET /health returns { ok: true }', async () => {
  const res = await request(buildApp()).get('/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
});

test('GET / is 404 until the landing page exists', async () => {
  const res = await request(buildApp()).get('/');
  assert.equal(res.status, 404);
});

test('GET /robots.txt returns 200', async () => {
  const res = await request(buildApp()).get('/robots.txt');
  assert.equal(res.status, 200);
});

test('every response carries a Content-Security-Policy with ws connect-src', async () => {
  const app = buildApp();
  for (const url of ['/health', '/', '/robots.txt']) {
    const res = await request(app).get(url);
    const csp = res.headers['content-security-policy'] || '';
    assert.ok(csp.includes("connect-src 'self' wss: ws:"), `${url}: ${csp}`);
  }
});

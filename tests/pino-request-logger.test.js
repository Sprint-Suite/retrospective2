// tests/pino-request-logger.unit.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const { Writable } = require('node:stream');
const { createLogger } = require('../lib/logger.js');
const { makeRequestLogger } = require('../middleware/requestLogger.js');

function capture() {
  const chunks = [];
  const stream = new Writable({
    write(c, _e, cb) {
      chunks.push(c.toString());
      cb();
    },
  });
  return {
    stream,
    text: () => chunks.join(''),
    records: () =>
      chunks
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
  };
}
function buildApp() {
  const cap = capture();
  const logger = createLogger({ level: 'info', stream: cap.stream });
  const app = express();
  app.use(makeRequestLogger(logger));
  app.get('/ok', (req, res) => res.json({ ok: true }));
  app.get('/missing', (req, res) => res.status(404).json({ no: true }));
  return { app, cap };
}
const tick = () => new Promise((r) => setImmediate(r));

test('generates a request id and echoes it in the X-Request-Id header', async () => {
  const { app } = buildApp();
  const res = await request(app).get('/ok');
  assert.equal(res.status, 200);
  assert.ok(res.headers['x-request-id']);
});

test('honors an inbound X-Request-Id', async () => {
  const { app, cap } = buildApp();
  const res = await request(app).get('/ok').set('X-Request-Id', 'abc-123');
  await tick();
  assert.equal(res.headers['x-request-id'], 'abc-123');
  assert.ok(cap.records().some((r) => r.req && r.req.id === 'abc-123'));
});

test('maps a 404 response to warn level', async () => {
  const { app, cap } = buildApp();
  await request(app).get('/missing');
  await tick();
  const rec = cap.records().find((r) => r.req && r.req.url === '/missing');
  assert.ok(rec);
  assert.equal(rec.level, 40);
});

test('never logs request headers (cookie stays private)', async () => {
  const { app, cap } = buildApp();
  await request(app).get('/ok').set('Cookie', 'retro_session=supersecretcookie');
  await tick();
  assert.ok(!cap.text().includes('supersecretcookie'));
});

test('masks sensitive query params in the logged url', async () => {
  const { app, cap } = buildApp();
  await request(app).get('/ok?token=topsecretquery');
  await tick();
  assert.ok(!cap.text().includes('topsecretquery'));
  assert.ok(cap.records().some((r) => r.req && r.req.url.startsWith('/ok')));
});

test('ignores an over-long inbound X-Request-Id (generates its own)', async () => {
  const { app } = buildApp();
  const huge = 'a'.repeat(5000);
  const res = await request(app).get('/ok').set('X-Request-Id', huge);
  assert.notEqual(res.headers['x-request-id'], huge);
  assert.equal(res.headers['x-request-id'].length, 36);
});

test('never logs response headers (Set-Cookie stays private)', async () => {
  const cap = capture();
  const logger = createLogger({ level: 'info', stream: cap.stream });
  const app = express();
  app.use(makeRequestLogger(logger));
  app.get('/setcookie', (req, res) => {
    res.setHeader('Set-Cookie', 'retro_session=supersecretsession; HttpOnly');
    res.json({ ok: true });
  });
  await request(app).get('/setcookie');
  await tick();
  assert.ok(!cap.text().includes('supersecretsession'));
  const rec = cap.records().find((r) => r.req && r.req.url === '/setcookie');
  assert.ok(rec);
  assert.equal(rec.res.statusCode, 200);
});

test('logs the route pattern, never the query string or a hostile request id', async () => {
  const cap = capture();
  const logger = createLogger({ level: 'info', stream: cap.stream });
  const app = express();
  app.use(makeRequestLogger(logger));
  app.get('/b/:id', (req, res) => res.json({ ok: true }));
  const res = await request(app).get('/b/abc?x=SECRETVALUE').set('X-Request-Id', '<script>');
  await tick();
  assert.ok(!cap.text().includes('SECRETVALUE'));
  assert.ok(!cap.text().includes('<script>'));
  assert.notEqual(res.headers['x-request-id'], '<script>');
  assert.ok(cap.records().some((r) => r.req && r.req.url === '/b/:id'));
});

test('unmatched requests log the path without the query string', async () => {
  const { app, cap } = buildApp();
  await request(app).get('/nowhere?x=SECRETVALUE');
  await tick();
  assert.ok(!cap.text().includes('SECRETVALUE'));
  assert.ok(cap.records().some((r) => r.req && r.req.url === '/nowhere'));
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Writable } = require('node:stream');
const request = require('supertest');
const { createLogger } = require('../lib/logger');
const { createApp } = require('../lib/app');
const { openDb } = require('../lib/db');
const { createRateLimiter } = require('../lib/rateLimit');
const { readConfig } = require('../lib/config');

const KEY_HEX = 'ab'.repeat(32);
const CONFIG = {
  port: 0,
  dbPath: ':memory:',
  publicOrigin: 'https://sprintretro.uk',
  tokenKey: Buffer.alloc(32, 7),
  createLimitPerHour: 10,
  turnstile: { siteKey: 'site-key-1', secret: 's', expectedHostname: 'sprintretro.uk' },
};
const BODY = { boardName: 'Sprint 12', yourName: 'Alice', turnstileToken: 'tok' };
const OK = { ok: true };

function build({ verdict = OK, limit = 10 } = {}) {
  const lines = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  const db = openDb(':memory:');
  const calls = [];
  const verifyTurnstile = async (token, address) => {
    calls.push({ token, address });
    return verdict;
  };
  const rateLimiter = createRateLimiter({ limit, windowMs: 3600_000 });
  const app = createApp({
    logger: createLogger({ level: 'info', stream }),
    db,
    config: CONFIG,
    verifyTurnstile,
    rateLimiter,
  });
  return { app, db, calls, rateLimiter, logs: () => lines.join('') };
}

const post = (app, body = BODY) => request(app).post('/api/boards').send(body);

test('valid body creates a board and returns three distinct 43-char secrets', async () => {
  const { app, db, calls } = build();
  const res = await post(app);
  assert.equal(res.status, 201);
  assert.deepEqual(Object.keys(res.body).sort(), [
    'boardId',
    'facilitatorSecret',
    'participantToken',
    'teamSecret',
  ]);
  const secrets = [res.body.teamSecret, res.body.facilitatorSecret, res.body.participantToken];
  for (const s of secrets) assert.match(s, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(new Set(secrets).size, 3);
  assert.equal(calls.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM boards').get().n, 1);
  const p = db.prepare('SELECT * FROM participants').get();
  assert.equal(p.name, 'Alice');
  assert.notEqual(p.facilitator_gen, null);
});

test('the database holds only hashes, never the secrets', async () => {
  const { app, db } = build();
  const res = await post(app);
  const dump = JSON.stringify([
    db.prepare('SELECT * FROM boards').all(),
    db.prepare('SELECT * FROM participants').all(),
    db.prepare('SELECT * FROM counters').all(),
  ]);
  for (const s of [res.body.teamSecret, res.body.facilitatorSecret, res.body.participantToken]) {
    assert.ok(!dump.includes(s));
  }
});

test('boards_created is bumped for the UTC day', async () => {
  const { app, db } = build();
  await post(app);
  await post(app);
  const row = db.prepare("SELECT * FROM counters WHERE name = 'boards_created'").get();
  assert.equal(row.value, 2);
  assert.equal(row.day, new Date().toISOString().slice(0, 10));
});

test('names are trimmed before storing', async () => {
  const { app, db } = build();
  await post(app, { ...BODY, boardName: '  Retro  ', yourName: ' Bob ' });
  assert.equal(db.prepare('SELECT name FROM boards').get().name, 'Retro');
  assert.equal(db.prepare('SELECT name FROM participants').get().name, 'Bob');
});

const INVALID = {
  'extra key': { ...BODY, extra: 1 },
  '61-char board name': { ...BODY, boardName: 'x'.repeat(61) },
  'blank board name': { ...BODY, boardName: '   ' },
  'blank your name': { ...BODY, yourName: '  ' },
  '31-char your name': { ...BODY, yourName: 'y'.repeat(31) },
  'missing token': { boardName: 'a', yourName: 'b' },
};
for (const [label, body] of Object.entries(INVALID)) {
  test(`invalid body (${label}) -> 400 and nothing written or verified`, async () => {
    const { app, db, calls } = build();
    const res = await post(app, body);
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'invalid_request' });
    assert.equal(calls.length, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM boards').get().n, 0);
  });
}

test('Turnstile rejected -> 403 and nothing written', async () => {
  const { app, db } = build({ verdict: { ok: false, reason: 'rejected' } });
  const res = await post(app);
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, { error: 'turnstile_rejected' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM boards').get().n, 0);
});

test('Turnstile unavailable -> 503 and nothing written', async () => {
  const { app, db } = build({ verdict: { ok: false, reason: 'unavailable' } });
  const res = await post(app);
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { error: 'turnstile_unavailable' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM boards').get().n, 0);
});

test('the 11th creation from one address in an hour -> 429', async () => {
  const { app } = build();
  for (let i = 0; i < 10; i++) assert.equal((await post(app)).status, 201);
  const res = await post(app);
  assert.equal(res.status, 429);
  assert.deepEqual(res.body, { error: 'rate_limited' });
});

test('Turnstile receives the client address from X-Real-IP behind loopback', async () => {
  const { app, calls } = build();
  await post(app).set('X-Real-IP', '203.0.113.9');
  assert.equal(calls[0].address, '203.0.113.9');
});

test('limits are per X-Real-IP behind loopback', async () => {
  const { app } = build({ limit: 1 });
  assert.equal((await post(app).set('X-Real-IP', '203.0.113.1')).status, 201);
  assert.equal((await post(app).set('X-Real-IP', '203.0.113.1')).status, 429);
  assert.equal((await post(app).set('X-Real-IP', '203.0.113.2')).status, 201);
});

test('invalid bodies do not consume limiter keys', async () => {
  const { app, rateLimiter } = build();
  await post(app, { ...BODY, extra: 1 });
  await post(app, { ...BODY, boardName: '' });
  assert.equal(rateLimiter.size(), 0);
  await post(app);
  assert.equal(rateLimiter.size(), 1);
});

test('IPv6 addresses in one /64 share a creation counter', async () => {
  const { app } = build({ limit: 1 });
  const first = await post(app).set('X-Real-IP', '2001:db8:1:2::1');
  const second = await post(app).set('X-Real-IP', '2001:db8:1:2:ffff::9');
  const other = await post(app).set('X-Real-IP', '2001:db8:1:3::1');
  assert.deepEqual([first.status, second.status, other.status], [201, 429, 201]);
});

test('malformed and oversized bodies get a coded error and are never logged', async () => {
  const { app, logs } = build();
  const broken = await request(app)
    .post('/api/boards')
    .set('Content-Type', 'application/json')
    .send('{"boardName":"ZZSecretBoardZZ","yourName":"ZZAliceZZ",');
  assert.equal(broken.status, 400);
  assert.deepEqual(broken.body, { error: 'invalid_request' });
  const big = await post(app, { ...BODY, boardName: 'ZZBigZZ'.repeat(1000) });
  assert.equal(big.status, 413);
  assert.deepEqual(big.body, { error: 'too_large' });
  await new Promise((r) => setImmediate(r));
  for (const s of ['ZZSecretBoardZZ', 'ZZAliceZZ', 'ZZBigZZ']) assert.ok(!logs().includes(s));
});

test('GET /api/config returns only the Turnstile site key', async () => {
  const { app } = build();
  const res = await request(app).get('/api/config');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { turnstileSiteKey: 'site-key-1' });
});

test('/api responses are no-store', async () => {
  const { app } = build();
  const res = await post(app);
  assert.equal(res.headers['cache-control'], 'no-store');
  const cfg = await request(app).get('/api/config');
  assert.equal(cfg.headers['cache-control'], 'no-store');
  const missing = await request(app).get('/api/nope');
  assert.equal(missing.headers['cache-control'], 'no-store');
});

test('CSP allows the Turnstile origin for scripts and frames', async () => {
  const { app } = build();
  const csp = (await request(app).get('/health')).headers['content-security-policy'];
  assert.match(csp, /script-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com/);
  assert.ok(csp.includes("connect-src 'self' wss://sprintretro.uk"));
});

test('logs contain neither names nor secrets', async () => {
  const { app, logs } = build();
  const res = await post(app, { ...BODY, boardName: 'ZZBoardNameZZ', yourName: 'ZZPersonZZ' });
  await post(app, { ...BODY, boardName: '' });
  await new Promise((r) => setImmediate(r));
  const text = logs();
  assert.ok(text.length > 0);
  for (const s of [
    'ZZBoardNameZZ',
    'ZZPersonZZ',
    res.body.teamSecret,
    res.body.facilitatorSecret,
  ]) {
    assert.ok(!text.includes(s));
  }
  assert.ok(!text.includes(res.body.participantToken));
  assert.ok(text.includes('/api/boards'));
});

const FULL_ENV = {
  RETRO_TOKEN_KEY: KEY_HEX,
  TURNSTILE_SITE_KEY: 'site',
  TURNSTILE_SECRET_KEY: 'secret',
  PUBLIC_ORIGIN: 'https://sprintretro.uk',
};

test('readConfig parses a complete environment', () => {
  const c = readConfig({ ...FULL_ENV, NODE_ENV: 'production' });
  assert.equal(c.tokenKey.length, 32);
  assert.equal(c.port, 3001);
  assert.equal(c.createLimitPerHour, 10);
  assert.equal(c.publicOrigin, 'https://sprintretro.uk');
  assert.equal(c.turnstile.expectedHostname, 'sprintretro.uk');
  assert.match(c.dbPath, /data[\\/]whiteboard\.db$/);
});

test('readConfig honours CREATE_LIMIT_PER_HOUR, PORT and WHITEBOARD_DB_PATH', () => {
  const c = readConfig({
    ...FULL_ENV,
    CREATE_LIMIT_PER_HOUR: '3',
    PORT: '4000',
    WHITEBOARD_DB_PATH: '/tmp/x.db',
  });
  assert.equal(c.createLimitPerHour, 3);
  assert.equal(c.port, 4000);
  assert.equal(c.dbPath, '/tmp/x.db');
});

test('readConfig throws in production without RETRO_TOKEN_KEY', () => {
  const env = { ...FULL_ENV, NODE_ENV: 'production' };
  delete env.RETRO_TOKEN_KEY;
  assert.throws(() => readConfig(env), /RETRO_TOKEN_KEY/);
});

for (const bad of ['', 'abc', 'zz'.repeat(32), 'ab'.repeat(31), 'ab'.repeat(33)]) {
  test(`readConfig rejects RETRO_TOKEN_KEY ${JSON.stringify(bad.slice(0, 8))} (${bad.length} chars)`, () => {
    for (const NODE_ENV of ['production', 'development']) {
      assert.throws(
        () => readConfig({ ...FULL_ENV, NODE_ENV, RETRO_TOKEN_KEY: bad }),
        /RETRO_TOKEN_KEY/,
      );
    }
  });
}

for (const name of ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'PUBLIC_ORIGIN']) {
  test(`readConfig throws without ${name}`, () => {
    const env = { ...FULL_ENV, NODE_ENV: 'production', [name]: '' };
    assert.throws(() => readConfig(env), new RegExp(name));
  });
}

test('readConfig rejects a non-positive CREATE_LIMIT_PER_HOUR', () => {
  assert.throws(
    () => readConfig({ ...FULL_ENV, CREATE_LIMIT_PER_HOUR: '0' }),
    /CREATE_LIMIT_PER_HOUR/,
  );
});

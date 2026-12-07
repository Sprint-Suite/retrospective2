'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { Writable } = require('node:stream');
const { createLogger } = require('../lib/logger.js');
const { createApp } = require('../lib/app.js');
const { wsOrigin } = require('../lib/config.js');

function buildApp() {
  const sink = new Writable({
    write(_c, _e, cb) {
      cb();
    },
  });
  return createApp({
    logger: createLogger({ stream: sink }),
    config: { publicOrigin: 'https://sprintretro.uk' },
  });
}

test('GET /health returns { ok: true }', async () => {
  const res = await request(buildApp()).get('/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
});

test('GET / serves the splash page', async () => {
  const res = await request(buildApp()).get('/');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/html/);
  assert.match(res.text, /id="create-form"/);
});

test('GET /b/:boardId serves the board page', async () => {
  const res = await request(buildApp()).get('/b/AAAAAAAAAAAAAAAAAAAAAA');
  assert.equal(res.status, 200);
  assert.match(res.text, /id="board-title"/);
});

test('GET /b/:boardId with a malformed id is 404', async () => {
  const res = await request(buildApp()).get('/b/not..valid');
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
    assert.ok(csp.includes("connect-src 'self' wss://sprintretro.uk"), `${url}: ${csp}`);
    assert.equal(/\bwss?:(?!\/\/)/.test(csp), false, `${url}: scheme-only ws source in ${csp}`);
  }
});

test('wsOrigin maps http(s) origins to ws(s)', () => {
  assert.equal(wsOrigin('https://sprintretro.uk'), 'wss://sprintretro.uk');
  assert.equal(wsOrigin('http://localhost:3001'), 'ws://localhost:3001');
});

test('GET /privacy serves the privacy page with the contact address', async () => {
  const res = await request(buildApp()).get('/privacy');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/html/);
  assert.match(res.text, /david@sprintsuite\.uk/);
});

test('each sitemap URL serves a 200 page whose canonical is that exact URL', async () => {
  const app = buildApp();
  const sitemap = await request(app).get('/sitemap.xml');
  const locs = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.length > 0);
  for (const loc of locs) {
    const res = await request(app).get(new URL(loc).pathname);
    assert.equal(res.status, 200, loc);
    const canonicals = [...res.text.matchAll(/<link rel="canonical" href="([^"]+)"/g)];
    assert.deepEqual(
      canonicals.map((m) => m[1]),
      [loc],
      loc,
    );
  }
});

test('duplicate addresses of the public pages 301 to the canonical path', async () => {
  const app = buildApp();
  const cases = {
    '/index.html': '/',
    '/privacy.html': '/privacy',
    '/privacy/': '/privacy',
    '/privacy/?x=1': '/privacy?x=1',
    '/%69ndex.html': '/',
    '/privacy%2ehtml': '/privacy',
    '/%2Findex.html': '/',
    '//privacy.html': '/privacy',
    '/css/%2e%2e/index.html': '/',
  };
  for (const [from, to] of Object.entries(cases)) {
    const res = await request(app).get(from);
    assert.equal(res.status, 301, from);
    assert.equal(res.headers.location, to, from);
  }
});

test('pages are not served at other casings or as the raw board template', async () => {
  const app = buildApp();
  for (const url of [
    '/board.html',
    '/%62oard.html',
    '/%2Fboard.html',
    '//board.html',
    '/Privacy',
    '/PRIVACY',
  ]) {
    const res = await request(app).get(url);
    assert.equal(res.status, 404, url);
  }
});

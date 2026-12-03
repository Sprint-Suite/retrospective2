'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTurnstileVerifier, readTurnstileConfig } = require('../lib/turnstile');

const HOST = 'sprintretro.uk';

function reply(body, status = 200) {
  return async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
}

function make(fetchImpl, timeoutMs) {
  return createTurnstileVerifier({
    secret: 's3cret',
    expectedHostname: HOST,
    fetchImpl,
    timeoutMs,
  });
}

test('success with matching hostname -> ok, sends remoteip', async () => {
  let seen;
  const verify = make(async (url, init) => {
    seen = { url, init };
    return { ok: true, status: 200, json: async () => ({ success: true, hostname: HOST }) };
  });
  assert.deepEqual(await verify('tok', '1.2.3.4'), { ok: true });
  assert.equal(seen.url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.equal(seen.init.method, 'POST');
  const params = new URLSearchParams(String(seen.init.body));
  assert.equal(params.get('remoteip'), '1.2.3.4');
  assert.equal(params.get('response'), 'tok');
  assert.equal(params.get('secret'), 's3cret');
});

test('success:false -> rejected', async () => {
  const verify = make(reply({ success: false, hostname: HOST }));
  assert.deepEqual(await verify('tok', '1.2.3.4'), { ok: false, reason: 'rejected' });
});

test('wrong hostname -> rejected', async () => {
  const verify = make(reply({ success: true, hostname: 'evil.example' }));
  assert.deepEqual(await verify('tok', '1.2.3.4'), { ok: false, reason: 'rejected' });
});

test('fetch rejects -> unavailable', async () => {
  const verify = make(async () => {
    throw new Error('boom');
  });
  assert.deepEqual(await verify('tok', '1.2.3.4'), { ok: false, reason: 'unavailable' });
});

test('HTTP 500 -> unavailable', async () => {
  const verify = make(reply({}, 500));
  assert.deepEqual(await verify('tok', '1.2.3.4'), { ok: false, reason: 'unavailable' });
});

test('timeout -> unavailable', async () => {
  const hang = (url, { signal }) =>
    new Promise((resolve, reject) => {
      const keepAlive = setTimeout(() => {}, 5000); // AbortSignal.timeout is unref'd
      signal.addEventListener('abort', () => {
        clearTimeout(keepAlive);
        reject(signal.reason);
      });
    });
  const verify = make(hang, 20);
  assert.deepEqual(await verify('tok', '1.2.3.4'), { ok: false, reason: 'unavailable' });
});

test('constructor throws without secret', () => {
  assert.throws(() => createTurnstileVerifier({ expectedHostname: HOST }), /secret/);
  assert.throws(() => createTurnstileVerifier({ secret: '', expectedHostname: HOST }), /secret/);
});

test('constructor throws without expectedHostname', () => {
  assert.throws(() => createTurnstileVerifier({ secret: 's3cret' }), /expectedHostname/);
  assert.throws(
    () => createTurnstileVerifier({ secret: 's3cret', expectedHostname: '' }),
    /expectedHostname/,
  );
});

test('200 non-JSON body -> unavailable', async () => {
  const verify = make(async () => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError('bad');
    },
  }));
  assert.deepEqual(await verify('tok', '1.2.3.4'), { ok: false, reason: 'unavailable' });
});

test('200 null body -> unavailable', async () => {
  const verify = make(reply(null));
  assert.deepEqual(await verify('tok', '1.2.3.4'), { ok: false, reason: 'unavailable' });
});

test('readTurnstileConfig defaults the expected hostname to sprintretro.uk', () => {
  const config = readTurnstileConfig({
    TURNSTILE_SITE_KEY: 'site',
    TURNSTILE_SECRET_KEY: 'secret',
  });
  assert.deepEqual(config, {
    siteKey: 'site',
    secret: 'secret',
    expectedHostname: 'sprintretro.uk',
  });
});

test('readTurnstileConfig takes TURNSTILE_EXPECTED_HOSTNAME when set', () => {
  const env = {
    TURNSTILE_SITE_KEY: 's',
    TURNSTILE_SECRET_KEY: 'x',
    TURNSTILE_EXPECTED_HOSTNAME: 'staging.example',
  };
  assert.equal(readTurnstileConfig(env).expectedHostname, 'staging.example');
});

for (const missing of ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY']) {
  test(`readTurnstileConfig throws without ${missing}`, () => {
    const env = { TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET_KEY: 'secret', [missing]: '' };
    assert.throws(() => readTurnstileConfig(env), new RegExp(missing));
  });
}

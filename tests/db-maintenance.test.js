'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readConfig } = require('../lib/config');
const { dbPath } = require('../scripts/db-maintenance');

const APP_ENV = {
  RETRO_TOKEN_KEY: 'ab'.repeat(32),
  PUBLIC_ORIGIN: 'https://sprintretro.uk',
  TURNSTILE_SITE_KEY: 'site',
  TURNSTILE_SECRET_KEY: 'secret',
};

test('maintenance opens the same database path as the app', () => {
  assert.equal(dbPath({}), readConfig(APP_ENV).dbPath);
  const override = { WHITEBOARD_DB_PATH: '/var/lib/retrospective/whiteboard.db' };
  assert.equal(dbPath(override), readConfig({ ...APP_ENV, ...override }).dbPath);
});

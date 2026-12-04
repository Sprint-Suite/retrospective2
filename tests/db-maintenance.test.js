'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { readConfig } = require('../lib/config');
const { openDb } = require('../lib/db');
const { main, dbPath } = require('../scripts/db-maintenance');

const APP_ENV = {
  PUBLIC_ORIGIN: 'https://sprintretro.uk',
  TURNSTILE_SITE_KEY: 'site',
  TURNSTILE_SECRET_KEY: 'secret',
};
const NOW = Date.parse('2026-12-04T10:00:00Z');

test('maintenance opens the same database path as the app', () => {
  assert.equal(dbPath({}), readConfig(APP_ENV).dbPath);
  const override = { WHITEBOARD_DB_PATH: '/var/lib/retrospective/whiteboard.db' };
  assert.equal(dbPath(override), readConfig({ ...APP_ENV, ...override }).dbPath);
});

function capture(fn) {
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(line);
  try {
    return { code: fn(), lines };
  } finally {
    console.log = original;
  }
}

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maint-'));
  return { dir, file: path.join(dir, 'whiteboard.db') };
}

test('sweep succeeds while another connection blocks the checkpoint', () => {
  const { dir, file } = tempDb();
  openDb(file).close();
  const writer = new Database(file);
  writer.pragma('wal_autocheckpoint = 0');
  writer.prepare("INSERT INTO counters (day, name, value) VALUES ('2026-12-01', 'x', 1)").run();
  const reader = new Database(file);
  reader.prepare('BEGIN').run();
  reader.prepare('SELECT COUNT(*) FROM counters').get();
  writer.prepare("INSERT INTO counters (day, name, value) VALUES ('2026-12-02', 'x', 1)").run();
  try {
    const { code, lines } = capture(() => main(['sweep'], { WHITEBOARD_DB_PATH: file }));
    assert.equal(code, 0);
    assert.deepEqual(lines, ['swept 0 boards']);
  } finally {
    reader.close();
    writer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('counters prints one line per day, newest first, missing names as 0', () => {
  const { dir, file } = tempDb();
  const db = openDb(file);
  const put = db.prepare('INSERT INTO counters (day, name, value) VALUES (?, ?, ?)');
  put.run('2026-12-04', 'boards_created', 3);
  put.run('2026-12-04', 'notes_created', 41);
  put.run('2026-12-04', 'exports', 2);
  put.run('2026-12-02', 'notes_created', 5);
  put.run('2026-01-01', 'boards_created', 9);
  db.close();
  try {
    const { code, lines } = capture(() => main(['counters'], { WHITEBOARD_DB_PATH: file }, NOW));
    assert.equal(code, 0);
    assert.deepEqual(lines.join('\n').split('\n'), [
      '2026-12-04 boards_created=3 notes_created=41 exports=2',
      '2026-12-02 boards_created=0 notes_created=5 exports=0',
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

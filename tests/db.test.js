'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const {
  openDb,
  LegacySchemaError,
  CheckpointIncompleteError,
  SchemaTooNewError,
  MIGRATIONS,
} = require('../lib/db');

const WBRD = 0x57425244;
const INSERT_BOARD =
  "INSERT INTO boards (id, name, team_hash, facilitator_hash, created_at, expires_at) VALUES ('b', 'n', 't', 'f', 1, 2)";

const tempDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const sha = (file) => nodeCrypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const applicationIdOnDisk = (file) => fs.readFileSync(file).readUInt32BE(68);

function snapshot(dir) {
  return Object.fromEntries(fs.readdirSync(dir).map((name) => [name, sha(path.join(dir, name))]));
}

// Opens a WAL writer that never checkpoints, runs setup, then copies the main
// file and both sidecars to a new directory while the writer is still open.
function copyWhileHeld(setup, existing) {
  const dir = tempDir('held-');
  const file = existing ?? path.join(dir, 'source.db');
  const writer = new Database(file);
  writer.pragma('journal_mode = WAL');
  writer.pragma('wal_autocheckpoint = 0');
  setup(writer);
  const copyDir = tempDir('copy-');
  const copy = path.join(copyDir, 'whiteboard.db');
  for (const suffix of ['', '-wal', '-shm']) fs.copyFileSync(file + suffix, copy + suffix);
  writer.close();
  return { copy, copyDir };
}

function assertRefusedUntouched(copy, copyDir, message) {
  const before = snapshot(copyDir);
  assert.throws(
    () => openDb(copy),
    (err) => err instanceof LegacySchemaError && message.test(err.message),
  );
  assert.deepEqual(snapshot(copyDir), before);
}

test('a legacy database whose schema is only in its WAL is refused untouched', () => {
  const { copy, copyDir } = copyWhileHeld((db) => {
    db.exec(
      "CREATE TABLE retros (id TEXT PRIMARY KEY, name TEXT); INSERT INTO retros VALUES ('a', 'b')",
    );
  });
  assert.ok(fs.statSync(`${copy}-wal`).size > 0);
  assertRefusedUntouched(copy, copyDir, /not identified as a whiteboard database/);
});

test('a checkpointed legacy database is refused untouched', () => {
  const dir = tempDir('legacy-');
  const file = path.join(dir, 'retros.db');
  const legacy = new Database(file);
  legacy.pragma('journal_mode = WAL');
  legacy.exec('CREATE TABLE retros (id TEXT PRIMARY KEY, name TEXT)');
  legacy.close();
  assertRefusedUntouched(file, dir, /not identified as a whiteboard database/);
});

test('a whiteboard database copied before its first checkpoint is refused untouched', () => {
  const { copy, copyDir } = copyWhileHeld((db) => {
    db.exec(`PRAGMA application_id = ${WBRD}; CREATE TABLE boards (id TEXT PRIMARY KEY)`);
  });
  assertRefusedUntouched(copy, copyDir, /Unclassified database.*docs\/deployment\.md/);
});

test('openDb writes the whiteboard application_id into the main file header', () => {
  const file = path.join(tempDir('fresh-'), 'whiteboard.db');
  const db = openDb(file);
  assert.equal(applicationIdOnDisk(file), WBRD);
  assert.equal(db.pragma('application_id', { simple: true }), WBRD);
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
  db.close();
  openDb(file).close();
});

test('a whiteboard database with a checkpointed header and a live WAL opens', () => {
  const dir = tempDir('live-');
  const file = path.join(dir, 'whiteboard.db');
  openDb(file).close();
  const { copy } = copyWhileHeld((db) => {
    db.prepare(INSERT_BOARD).run();
  }, file);
  assert.ok(fs.statSync(`${copy}-wal`).size > 0);
  const db = openDb(copy);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM boards').get().n, 1);
  db.close();
});

test('an empty main file with a non-empty WAL is refused', () => {
  const dir = tempDir('orphan-');
  const file = path.join(dir, 'whiteboard.db');
  fs.writeFileSync(file, '');
  fs.writeFileSync(`${file}-wal`, 'x');
  assertRefusedUntouched(file, dir, /not identified as a whiteboard database/);
});

test('a database newer than this code is refused', () => {
  const file = path.join(tempDir('newer-'), 'whiteboard.db');
  openDb(file).close();
  const other = new Database(file);
  other.pragma('user_version = 99');
  other.close();
  assert.throws(() => openDb(file), SchemaTooNewError);
});

test('openDb refuses to start when the checkpoint is blocked by a reader', () => {
  const file = path.join(tempDir('busy-'), 'whiteboard.db');
  openDb(file).close();
  const writer = new Database(file);
  writer.pragma('wal_autocheckpoint = 0');
  const reader = new Database(file);
  reader.exec('BEGIN');
  reader.prepare('SELECT COUNT(*) FROM boards').get();
  writer.prepare(INSERT_BOARD).run();
  assert.throws(() => openDb(file, { busyTimeoutMs: 0 }), CheckpointIncompleteError);
  reader.exec('COMMIT');
  reader.close();
  writer.close();
  openDb(file).close();
});

test('requireCheckpoint: false opens despite a reader blocking the checkpoint', () => {
  const file = path.join(tempDir('tolerant-'), 'whiteboard.db');
  openDb(file).close();
  const writer = new Database(file);
  writer.pragma('wal_autocheckpoint = 0');
  const reader = new Database(file);
  reader.exec('BEGIN');
  reader.prepare('SELECT COUNT(*) FROM boards').get();
  writer.prepare(INSERT_BOARD).run();
  const db = openDb(file, { busyTimeoutMs: 0, requireCheckpoint: false });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM boards').get().n, 1);
  db.close();
  reader.exec('COMMIT');
  reader.close();
  writer.close();
});

test('a version-1 file keeps its boards and migrates to the current schema', () => {
  const file = path.join(tempDir('v1-'), 'whiteboard.db');
  const old = new Database(file);
  old.pragma('journal_mode = WAL');
  old.exec(MIGRATIONS[0]);
  old.pragma('user_version = 1');
  old.prepare(INSERT_BOARD).run();
  old.close();
  const db = openDb(file);
  assert.equal(db.pragma('user_version', { simple: true }), MIGRATIONS.length);
  const board = db.prepare("SELECT next_note_no, next_action_no FROM boards WHERE id = 'b'").get();
  assert.deepEqual(board, { next_note_no: 1, next_action_no: 1 });
  db.close();
});

test('migration 4 upgrades a version-3 file and a fresh one to the same columns', () => {
  const file = path.join(tempDir('v3-'), 'whiteboard.db');
  const old = new Database(file);
  old.pragma('journal_mode = WAL');
  MIGRATIONS.slice(0, 3).forEach((sql) => old.exec(sql));
  old.pragma('user_version = 3');
  old.prepare(INSERT_BOARD).run();
  old.close();
  const upgraded = openDb(file);
  const fresh = openDb(':memory:');
  const columns = (db, table) => db.pragma(`table_info(${table})`).map((c) => c.name);
  for (const table of ['boards', 'items', 'links']) {
    assert.deepEqual(columns(upgraded, table), columns(fresh, table));
  }
  const row = upgraded.prepare("SELECT * FROM boards WHERE id = 'b'").get();
  assert.equal(row.team_gen, 1);
  assert.equal(row.timer_duration_ms, 300000);
  assert.equal(row.tidy_undo, null);
  upgraded.close();
  fresh.close();
});

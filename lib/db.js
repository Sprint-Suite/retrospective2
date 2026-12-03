'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

class LegacySchemaError extends Error {
  constructor(file) {
    super(`${file} is an old-style database; the whiteboard needs a new file`);
    this.name = 'LegacySchemaError';
  }
}

const MIGRATIONS = [
  `CREATE TABLE boards (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     team_hash TEXT NOT NULL,
     facilitator_hash TEXT NOT NULL,
     facilitator_gen INTEGER NOT NULL DEFAULT 1,
     locked INTEGER NOT NULL DEFAULT 0,
     ever_had_item INTEGER NOT NULL DEFAULT 0,
     revision INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   );
   CREATE TABLE participants (
     id TEXT PRIMARY KEY,
     board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     token_hash TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     colour TEXT NOT NULL,
     facilitator_gen INTEGER,
     removed INTEGER NOT NULL DEFAULT 0,
     joined_at INTEGER NOT NULL
   );
   CREATE INDEX participants_board ON participants(board_id);
   CREATE TABLE counters (
     day TEXT NOT NULL,
     name TEXT NOT NULL,
     value INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (day, name)
   );`,
];

// Reads the SQLite file header directly: opening a WAL-mode file through
// SQLite, even read-only, creates -wal/-shm files.
const USER_VERSION_OFFSET = 60;
const SCHEMA_CELL_COUNT_OFFSET = 103;

function assertNotLegacy(file) {
  if (file === ':memory:' || !fs.existsSync(file)) return;
  const head = Buffer.alloc(SCHEMA_CELL_COUNT_OFFSET + 2);
  const fd = fs.openSync(file, 'r');
  let read;
  try {
    read = fs.readSync(fd, head, 0, head.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (read < head.length) return;
  const version = head.readUInt32BE(USER_VERSION_OFFSET);
  const schemaObjects = head.readUInt16BE(SCHEMA_CELL_COUNT_OFFSET);
  if (version === 0 && schemaObjects > 0) throw new LegacySchemaError(file);
}

function migrate(db) {
  const current = db.pragma('user_version', { simple: true });
  MIGRATIONS.slice(current).forEach((sql, i) => {
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${current + i + 1}`);
    })();
  });
}

function openDb(file) {
  assertNotLegacy(file);
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('secure_delete = ON');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

module.exports = { openDb, LegacySchemaError };

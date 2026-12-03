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

function assertNotLegacy(file) {
  if (file === ':memory:' || !fs.existsSync(file)) return;
  const probe = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const version = probe.pragma('user_version', { simple: true });
    const tables = probe
      .prepare(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .get().n;
    if (version === 0 && tables > 0) throw new LegacySchemaError(file);
  } finally {
    probe.close();
  }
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

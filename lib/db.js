'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const APPLICATION_ID = 0x57425244; // "WBRD"
const RECOVERY = 'see "Unclassified database" in docs/deployment.md';

class LegacySchemaError extends Error {
  constructor(file, reason) {
    super(
      `${file} is not identified as a whiteboard database (${reason}); left untouched, ${RECOVERY}`,
    );
    this.name = 'LegacySchemaError';
  }
}

class SchemaTooNewError extends Error {
  constructor(file, version) {
    super(
      `${file} has schema version ${version}, newer than this code knows; deploy the newer code`,
    );
    this.name = 'SchemaTooNewError';
  }
}

class CheckpointIncompleteError extends Error {
  constructor(file, result) {
    super(
      `${file}: startup checkpoint incomplete (${JSON.stringify(result)}); another process holds it`,
    );
    this.name = 'CheckpointIncompleteError';
  }
}

const MIGRATIONS = [
  `PRAGMA application_id = ${APPLICATION_ID};
   CREATE TABLE boards (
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
  `ALTER TABLE boards ADD COLUMN next_note_no INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE boards ADD COLUMN next_action_no INTEGER NOT NULL DEFAULT 1;
   CREATE TABLE items (
     id TEXT PRIMARY KEY,
     board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     kind TEXT NOT NULL CHECK (kind IN ('note','action')),
     number INTEGER NOT NULL,
     author_id TEXT NOT NULL REFERENCES participants(id),
     text TEXT NOT NULL DEFAULT '',
     x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
     version INTEGER NOT NULL DEFAULT 1,
     deleted_at INTEGER,
     created_at INTEGER NOT NULL,
     UNIQUE (board_id, kind, number)
   );
   CREATE INDEX items_board ON items(board_id, deleted_at);`,
  `CREATE TABLE activity (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     at INTEGER NOT NULL,
     actor_id TEXT NOT NULL REFERENCES participants(id),
     kind TEXT NOT NULL,
     item_id TEXT,
     item_ref TEXT,
     detail TEXT
   );
   CREATE INDEX activity_board ON activity(board_id, id);`,
  `ALTER TABLE boards ADD COLUMN tidy_undo TEXT;
   ALTER TABLE boards ADD COLUMN team_gen INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE boards ADD COLUMN timer_duration_ms INTEGER NOT NULL DEFAULT 300000;
   ALTER TABLE boards ADD COLUMN timer_ends_at INTEGER;
   ALTER TABLE boards ADD COLUMN timer_remaining_ms INTEGER;
   ALTER TABLE items ADD COLUMN owner TEXT NOT NULL DEFAULT '';
   CREATE TABLE links (
     action_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
     note_id TEXT NOT NULL,
     note_number INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (action_id, note_id)
   );`,
];

// Classifies the file from its header and sidecar sizes alone: opening a
// WAL-mode file through SQLite, even read-only, creates -wal/-shm files.
const HEADER_BYTES = 100;
const APPLICATION_ID_OFFSET = 68;

const sizeOf = (file) => (fs.existsSync(file) ? fs.statSync(file).size : 0);

function readHeader(file) {
  const head = Buffer.alloc(HEADER_BYTES);
  const fd = fs.openSync(file, 'r');
  try {
    return fs.readSync(fd, head, 0, HEADER_BYTES, 0) === HEADER_BYTES ? head : null;
  } finally {
    fs.closeSync(fd);
  }
}

function assertWhiteboardFile(file) {
  if (file === ':memory:') return;
  const walSize = sizeOf(`${file}-wal`);
  if (sizeOf(file) === 0) {
    if (walSize > 0) throw new LegacySchemaError(file, 'empty main file with a non-empty -wal');
    return;
  }
  const head = readHeader(file);
  if (!head) throw new LegacySchemaError(file, 'main file shorter than a header');
  const id = head.readUInt32BE(APPLICATION_ID_OFFSET);
  if (id !== APPLICATION_ID) throw new LegacySchemaError(file, `application_id ${id}`);
}

function migrate(db, file) {
  const current = db.pragma('user_version', { simple: true });
  if (current > MIGRATIONS.length) throw new SchemaTooNewError(file, current);
  MIGRATIONS.slice(current).forEach((sql, i) => {
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${current + i + 1}`);
    })();
  });
}

// Every open runs a full checkpoint, so the application_id is in the main file
// before the server accepts a connection. Completion is enforced unless
// requireCheckpoint is false (maintenance).
function checkpoint(db, file, required) {
  const [result] = db.pragma('wal_checkpoint(TRUNCATE)');
  if (required && (result.busy !== 0 || result.log !== result.checkpointed)) {
    throw new CheckpointIncompleteError(file, result);
  }
}

// With requireCheckpoint false (maintenance beside a running server) an
// incomplete checkpoint is tolerated.
function openDb(file, { busyTimeoutMs = 5000, requireCheckpoint = true } = {}) {
  assertWhiteboardFile(file);
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file, { timeout: busyTimeoutMs });
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('secure_delete = ON');
    db.pragma('foreign_keys = ON');
    migrate(db, file);
    checkpoint(db, file, requireCheckpoint);
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

module.exports = {
  MIGRATIONS,
  openDb,
  LegacySchemaError,
  SchemaTooNewError,
  CheckpointIncompleteError,
};

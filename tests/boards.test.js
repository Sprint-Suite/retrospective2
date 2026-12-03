'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { openDb, LegacySchemaError } = require('../lib/db');
const boards = require('../lib/boards');

const HOUR = 3600 * 1000;
const NOW = 1_800_000_000_000;

function newBoard(db, now = NOW) {
  return boards.createBoard(db, { name: 'Sprint 1', teamHash: 't', facilitatorHash: 'f', now });
}

function join(db, boardId, n, extra = {}) {
  return boards.addParticipant(db, {
    boardId,
    tokenHash: `tok-${boardId}-${n}`,
    name: `P${n}`,
    isFacilitator: false,
    now: NOW,
    ...extra,
  });
}

test('create then get round-trips name and 14-day expiry', () => {
  const db = openDb(':memory:');
  const { id } = newBoard(db);
  const row = boards.getBoard(db, id);
  assert.equal(row.name, 'Sprint 1');
  assert.equal(row.expires_at - row.created_at, 1209600000);
  assert.equal(boards.getBoard(db, 'nope'), null);
  assert.equal(Buffer.from(id, 'base64url').length, 16);
});

test('deleting a board cascades participants', () => {
  const db = openDb(':memory:');
  const { id } = newBoard(db);
  join(db, id, 1);
  db.prepare('DELETE FROM boards WHERE id = ?').run(id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM participants').get().n, 0);
});

test('secure_delete is on and foreign keys enforced', () => {
  const db = openDb(':memory:');
  assert.equal(db.pragma('secure_delete', { simple: true }), 1);
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
  assert.equal(db.pragma('user_version', { simple: true }), 1);
});

test('openDb rejects a legacy database untouched', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-'));
  const file = path.join(dir, 'retros.db');
  const legacy = new Database(file);
  legacy.pragma('journal_mode = WAL');
  legacy.exec('CREATE TABLE retros (id TEXT PRIMARY KEY, name TEXT)');
  legacy.close();
  const hash = () => nodeCrypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const before = hash();
  assert.throws(() => openDb(file), LegacySchemaError);
  assert.equal(hash(), before);
  assert.deepEqual(fs.readdirSync(dir), ['retros.db']);
});

test('openDb reopens an existing current database', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reopen-'));
  const file = path.join(dir, 'w.db');
  openDb(file).close();
  const db = openDb(file);
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
  db.close();
});

test('sweepExpired removes expired and stale empty boards only', () => {
  const db = openDb(':memory:');
  const expired = newBoard(db, NOW - 15 * 24 * HOUR).id;
  const stale = newBoard(db, NOW - 24 * HOUR - 1).id;
  const fresh = newBoard(db, NOW - 23 * HOUR).id;
  const used = newBoard(db, NOW - 48 * HOUR).id;
  db.prepare('UPDATE boards SET ever_had_item = 1 WHERE id = ?').run(used);
  const deleted = boards.sweepExpired(db, NOW);
  assert.deepEqual(deleted.sort(), [expired, stale].sort());
  assert.ok(boards.getBoard(db, fresh));
  assert.ok(boards.getBoard(db, used));
});

test('findParticipantByToken is scoped to board and hides removed', () => {
  const db = openDb(':memory:');
  const a = newBoard(db).id;
  const b = newBoard(db).id;
  const p = join(db, a, 1);
  assert.equal(boards.findParticipantByToken(db, a, `tok-${a}-1`).id, p.id);
  assert.equal(boards.findParticipantByToken(db, b, `tok-${a}-1`), null);
  db.prepare('UPDATE participants SET removed = 1 WHERE id = ?').run(p.id);
  assert.equal(boards.findParticipantByToken(db, a, `tok-${a}-1`), null);
});

test('101st participant throws BoardFullError', () => {
  const db = openDb(':memory:');
  const { id } = newBoard(db);
  for (let i = 0; i < 100; i += 1) join(db, id, i);
  assert.throws(() => join(db, id, 100), boards.BoardFullError);
});

test('facilitator status follows the board generation', () => {
  const db = openDb(':memory:');
  const { id } = newBoard(db);
  const f = join(db, id, 1, { isFacilitator: true });
  const m = join(db, id, 2);
  assert.equal(boards.isFacilitator(db, f.id), true);
  assert.equal(boards.isFacilitator(db, m.id), false);
  boards.promoteToFacilitator(db, m.id);
  assert.equal(boards.isFacilitator(db, m.id), true);
  db.prepare('UPDATE boards SET facilitator_gen = 2 WHERE id = ?').run(id);
  assert.equal(boards.isFacilitator(db, f.id), false);
  assert.equal(boards.isFacilitator(db, 'missing'), false);
});

test('listParticipants excludes removed and reports roles', () => {
  const db = openDb(':memory:');
  const { id } = newBoard(db);
  const f = join(db, id, 1, { isFacilitator: true });
  const gone = join(db, id, 2);
  db.prepare('UPDATE participants SET removed = 1 WHERE id = ?').run(gone.id);
  const list = boards.listParticipants(db, id);
  assert.deepEqual(list, [{ id: f.id, name: 'P1', colour: f.colour, isFacilitator: true }]);
});

test('bumpCounter increments per day and name', () => {
  const db = openDb(':memory:');
  boards.bumpCounter(db, 'boards_created', '2026-12-03');
  boards.bumpCounter(db, 'boards_created', '2026-12-03');
  boards.bumpCounter(db, 'boards_created', '2026-12-04');
  const rows = db.prepare('SELECT day, value FROM counters ORDER BY day').all();
  assert.deepEqual(rows, [
    { day: '2026-12-03', value: 2 },
    { day: '2026-12-04', value: 1 },
  ]);
});

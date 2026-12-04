'use strict';

const nodeCrypto = require('node:crypto');
const { pickColour } = require('./colours');

const BOARD_TTL_MS = 14 * 24 * 3600 * 1000;
const EMPTY_BOARD_TTL_MS = 24 * 3600 * 1000;
const MAX_PARTICIPANTS = 100;

class BoardFullError extends Error {
  constructor() {
    super('board has reached its participant limit');
    this.name = 'BoardFullError';
  }
}

function randomId() {
  return nodeCrypto.randomBytes(16).toString('base64url');
}

function createBoard(db, { name, teamHash, facilitatorHash, now }) {
  const id = randomId();
  db.prepare(
    `INSERT INTO boards (id, name, team_hash, facilitator_hash, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, name, teamHash, facilitatorHash, now, now + BOARD_TTL_MS);
  return { id };
}

function getBoard(db, id) {
  return db.prepare('SELECT * FROM boards WHERE id = ?').get(id) ?? null;
}

function addParticipant(db, { boardId, tokenHash, name, isFacilitator, now }) {
  return db.transaction(() => {
    const board = getBoard(db, boardId);
    const rows = db.prepare('SELECT colour FROM participants WHERE board_id = ?').all(boardId);
    if (rows.length >= MAX_PARTICIPANTS) throw new BoardFullError();
    const id = randomId();
    const colour = pickColour(rows.map((r) => r.colour));
    const gen = isFacilitator ? board.facilitator_gen : null;
    db.prepare(
      `INSERT INTO participants (id, board_id, token_hash, name, colour, facilitator_gen, joined_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, boardId, tokenHash, name, colour, gen, now);
    return { id, colour };
  })();
}

function promoteToFacilitator(db, participantId) {
  db.prepare(
    `UPDATE participants
     SET facilitator_gen = (SELECT facilitator_gen FROM boards WHERE boards.id = participants.board_id)
     WHERE id = ?`,
  ).run(participantId);
}

function isFacilitator(db, participantId) {
  const row = db
    .prepare(
      `SELECT 1 AS ok FROM participants p JOIN boards b ON b.id = p.board_id
       WHERE p.id = ? AND p.removed = 0 AND p.facilitator_gen = b.facilitator_gen`,
    )
    .get(participantId);
  return row !== undefined;
}

function isExpired(board, now) {
  return (
    board.expires_at <= now ||
    (board.ever_had_item === 0 && board.created_at < now - EMPTY_BOARD_TTL_MS)
  );
}

function sweepExpired(db, now) {
  return db.transaction(() => {
    const ids = db
      .prepare(
        `SELECT id FROM boards
         WHERE expires_at <= ? OR (ever_had_item = 0 AND created_at < ?)`,
      )
      .all(now, now - EMPTY_BOARD_TTL_MS)
      .map((r) => r.id);
    const del = db.prepare('DELETE FROM boards WHERE id = ?');
    ids.forEach((id) => del.run(id));
    return ids;
  })();
}

function findParticipantByToken(db, boardId, tokenHash) {
  return (
    db
      .prepare('SELECT * FROM participants WHERE board_id = ? AND token_hash = ? AND removed = 0')
      .get(boardId, tokenHash) ?? null
  );
}

function listParticipants(db, boardId) {
  return db
    .prepare(
      `SELECT p.id, p.name, p.colour, (p.facilitator_gen = b.facilitator_gen) AS fac
       FROM participants p JOIN boards b ON b.id = p.board_id
       WHERE p.board_id = ? AND p.removed = 0 ORDER BY p.joined_at, p.rowid`,
    )
    .all(boardId)
    .map((r) => ({ id: r.id, name: r.name, colour: r.colour, isFacilitator: r.fac === 1 }));
}

const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// Counters hold only a count per UTC day: never names, addresses or ids.
function bumpCounter(db, name, day) {
  db.prepare(
    `INSERT INTO counters (day, name, value) VALUES (?, ?, 1)
     ON CONFLICT(day, name) DO UPDATE SET value = value + 1`,
  ).run(day, name);
}

// Cascades to the board's participants, items, links and activity.
function deleteBoard(db, boardId) {
  return db.transaction(
    () => db.prepare('DELETE FROM boards WHERE id = ?').run(boardId).changes > 0,
  )();
}

module.exports = {
  randomId,
  BoardFullError,
  createBoard,
  getBoard,
  addParticipant,
  promoteToFacilitator,
  isFacilitator,
  isExpired,
  sweepExpired,
  findParticipantByToken,
  listParticipants,
  bumpCounter,
  utcDay,
  deleteBoard,
};

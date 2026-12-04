'use strict';
const { isFacilitator } = require('./boards');
const { newSecret, hashSecret } = require('./secrets');

// Current facilitators of the board, removed people excluded.
function facilitatorIds(db, boardId) {
  return db
    .prepare(
      `SELECT p.id FROM participants p JOIN boards b ON b.id = p.board_id
       WHERE p.board_id = ? AND p.removed = 0 AND p.facilitator_gen = b.facilitator_gen
       ORDER BY p.joined_at, p.rowid`,
    )
    .all(boardId)
    .map((r) => r.id);
}

// Null when participantId is not a current participant of this board.
function removeParticipant(db, boardId, participantId) {
  return db.transaction(() => {
    const row = db
      .prepare('SELECT name FROM participants WHERE id = ? AND board_id = ? AND removed = 0')
      .get(participantId, boardId);
    if (!row) return null;
    const wasFacilitator = isFacilitator(db, participantId);
    db.prepare('UPDATE participants SET removed = 1 WHERE id = ?').run(participantId);
    return { wasFacilitator, name: row.name };
  })();
}

// Every facilitator not in keepIds loses the role.
function rotateFacilitator(db, boardId, keepIds) {
  return db.transaction(() => {
    const secret = newSecret();
    const { facilitator_gen: gen } = db
      .prepare(
        `UPDATE boards SET facilitator_hash = ?, facilitator_gen = facilitator_gen + 1
         WHERE id = ? RETURNING facilitator_gen`,
      )
      .get(hashSecret(secret), boardId);
    const stamp = db.prepare(
      'UPDATE participants SET facilitator_gen = ? WHERE id = ? AND board_id = ?',
    );
    keepIds.forEach((id) => stamp.run(gen, id, boardId));
    return secret;
  })();
}

// The replacement team secret is never returned, so the old link dies and no new one exists.
function lockBoard(db, boardId) {
  const { changes } = db
    .prepare(
      `UPDATE boards SET locked = 1, team_hash = ?, team_gen = team_gen + 1
       WHERE id = ? AND locked = 0`,
    )
    .run(hashSecret(newSecret()), boardId);
  return changes === 1;
}

function issueTeamSecret(db, boardId) {
  const secret = newSecret();
  db.prepare('UPDATE boards SET team_hash = ?, team_gen = team_gen + 1 WHERE id = ?').run(
    hashSecret(secret),
    boardId,
  );
  return secret;
}

module.exports = {
  facilitatorIds,
  removeParticipant,
  rotateFacilitator,
  lockBoard,
  issueTeamSecret,
};

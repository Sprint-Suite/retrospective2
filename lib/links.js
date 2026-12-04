'use strict';

// A link outlives its note: note_id has no foreign key, so a purged note's link
// keeps the number it showed.

function addLink(db, action, note, now) {
  const { changes } = db
    .prepare(
      `INSERT OR IGNORE INTO links (action_id, note_id, note_number, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(action.id, note.id, note.number, now);
  return changes > 0;
}

function removeLink(db, actionId, noteId) {
  const { changes } = db
    .prepare('DELETE FROM links WHERE action_id = ? AND note_id = ?')
    .run(actionId, noteId);
  return changes > 0;
}

function countLinks(db, actionId) {
  return db.prepare('SELECT COUNT(*) AS n FROM links WHERE action_id = ?').get(actionId).n;
}

const toLink = (row) => ({ noteId: row.note_id, number: row.note_number });

function linksOf(db, actionId) {
  return db
    .prepare('SELECT * FROM links WHERE action_id = ? ORDER BY created_at, rowid')
    .all(actionId)
    .map(toLink);
}

function linksByAction(db, boardId) {
  const rows = db
    .prepare(
      `SELECT l.* FROM links l JOIN items i ON i.id = l.action_id
       WHERE i.board_id = ? ORDER BY l.created_at, l.rowid`,
    )
    .all(boardId);
  const byAction = new Map();
  for (const row of rows) {
    if (!byAction.has(row.action_id)) byAction.set(row.action_id, []);
    byAction.get(row.action_id).push(toLink(row));
  }
  return byAction;
}

module.exports = { addLink, removeLink, countLinks, linksOf, linksByAction };

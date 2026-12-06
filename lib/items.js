'use strict';

const { randomId } = require('./boards');
const { GEOMETRY, columnOf } = require('./geometry');
const { linksOf, linksByAction } = require('./links');

const NUMBER_COLUMN = { note: 'next_note_no', action: 'next_action_no' };

const select = (db, boardId, itemId) =>
  db.prepare('SELECT * FROM items WHERE board_id = ? AND id = ?').get(boardId, itemId) ?? null;

function createItem(db, { boardId, kind, authorId, geometry, now, text = '' }) {
  const column = NUMBER_COLUMN[kind];
  return db.transaction(() => {
    const { n } = db.prepare(`SELECT ${column} AS n FROM boards WHERE id = ?`).get(boardId);
    db.prepare(`UPDATE boards SET ${column} = ?, ever_had_item = 1 WHERE id = ?`).run(
      n + 1,
      boardId,
    );
    const id = randomId();
    const { x, y, w, h } = geometry;
    db.prepare(
      `INSERT INTO items (id, board_id, kind, number, author_id, x, y, w, h, created_at, text)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, boardId, kind, n, authorId, x, y, w, h, now, text);
    return select(db, boardId, id);
  })();
}

const getItem = select;

function listLiveItems(db, boardId) {
  return db
    .prepare(
      'SELECT * FROM items WHERE board_id = ? AND deleted_at IS NULL ORDER BY created_at, rowid',
    )
    .all(boardId);
}

function countLive(db, boardId) {
  return db
    .prepare('SELECT COUNT(*) AS n FROM items WHERE board_id = ? AND deleted_at IS NULL')
    .get(boardId).n;
}

function setGeometry(db, item, { x, y, w, h }) {
  db.prepare('UPDATE items SET x = ?, y = ?, w = ?, h = ? WHERE board_id = ? AND id = ?').run(
    x,
    y,
    w,
    h,
    item.board_id,
    item.id,
  );
}

function setText(db, item, text) {
  db.prepare('UPDATE items SET text = ?, version = version + 1 WHERE board_id = ? AND id = ?').run(
    text,
    item.board_id,
    item.id,
  );
}

function softDelete(db, item, now) {
  db.prepare(
    'UPDATE items SET deleted_at = ?, version = version + 1 WHERE board_id = ? AND id = ?',
  ).run(now, item.board_id, item.id);
}

function restoreItem(db, item) {
  db.prepare(
    'UPDATE items SET deleted_at = NULL, version = version + 1 WHERE board_id = ? AND id = ?',
  ).run(item.board_id, item.id);
}

function listDeletedItems(db, boardId) {
  return db
    .prepare(
      'SELECT * FROM items WHERE board_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC, id',
    )
    .all(boardId);
}

// Returns the purged ids, oldest first.
function purgeOldestDeleted(db, boardId, keep) {
  const ids = listDeletedItems(db, boardId)
    .slice(keep)
    .reverse()
    .map((item) => item.id);
  const remove = db.prepare('DELETE FROM items WHERE board_id = ? AND id = ?');
  for (const id of ids) remove.run(boardId, id);
  return ids;
}

const SLOT = { ...GEOMETRY.standard };
const ACTIONS_LEFT = 3 * GEOMETRY.columnWidth + 13;
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// The Tidy-grid slot in the Actions column, so a new action lands where Tidy would put it.
function actionSlot(liveItems) {
  const { maxHeight } = GEOMETRY;
  for (let i = 0; 72 + Math.floor(i / 2) * 146 + SLOT.h <= maxHeight; i++) {
    const slot = { x: ACTIONS_LEFT + (i % 2) * 194, y: 72 + Math.floor(i / 2) * 146, ...SLOT };
    if (!liveItems.some((item) => overlaps(slot, item))) return slot;
  }
  const column = liveItems.filter((item) => columnOf(item) === 'actions');
  const lowest = Math.max(0, ...column.map((item) => item.y + item.h));
  return { x: ACTIONS_LEFT, y: Math.min(lowest + 16, maxHeight - SLOT.h), ...SLOT };
}

function setOwner(db, item, owner) {
  db.prepare('UPDATE items SET owner = ? WHERE board_id = ? AND id = ?').run(
    owner,
    item.board_id,
    item.id,
  );
}

function toWire(item, links) {
  const { id, kind, number, text, owner, x, y, w, h, version } = item;
  return {
    id,
    kind,
    number,
    authorId: item.author_id,
    text,
    owner,
    x,
    y,
    w,
    h,
    version,
    deleted: item.deleted_at !== null,
    deletedAt: item.deleted_at,
    links,
  };
}

const wireItem = (db, item) => toWire(item, item.kind === 'action' ? linksOf(db, item.id) : []);

function wireItems(db, boardId, rows) {
  const byAction = linksByAction(db, boardId);
  return rows.map((row) => toWire(row, byAction.get(row.id) ?? []));
}

module.exports = {
  createItem,
  getItem,
  listLiveItems,
  countLive,
  listDeletedItems,
  setGeometry,
  setText,
  softDelete,
  restoreItem,
  purgeOldestDeleted,
  actionSlot,
  setOwner,
  wireItem,
  wireItems,
};

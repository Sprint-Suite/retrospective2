'use strict';

const ACTIVITY_KINDS = [
  'joined',
  'created',
  'edited',
  'moved',
  'resized',
  'deleted',
  'restored',
  'purged',
  'tidied',
  'untidied',
  'timer_started',
  'timer_paused',
  'timer_reset',
  'removed',
  'locked',
  'link_issued',
];
const MAX_ROWS = 2000;

const REF_PREFIX = { note: '#', action: 'A' };
const itemRef = (item) => (item ? `${REF_PREFIX[item.kind]}${item.number}` : null);

const SELECT_ENTRY = `
  SELECT a.id, a.at, a.kind, a.item_id, a.item_ref, a.detail,
         p.id AS actor_id, p.name AS actor_name, p.colour AS actor_colour
  FROM activity a JOIN participants p ON p.id = a.actor_id`;

function toEntry(row) {
  return {
    id: row.id,
    at: row.at,
    kind: row.kind,
    itemId: row.item_id,
    ref: row.item_ref,
    detail: row.detail === null ? null : JSON.parse(row.detail),
    actor: { id: row.actor_id, name: row.actor_name, colour: row.actor_colour },
  };
}

function logActivity(db, { boardId, actorId, kind, item = null, detail = null, now }) {
  return db.transaction(() => {
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO activity (board_id, at, actor_id, kind, item_id, item_ref, detail)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        boardId,
        now,
        actorId,
        kind,
        item?.id ?? null,
        itemRef(item),
        detail === null ? null : JSON.stringify(detail),
      );
    db.prepare(
      `DELETE FROM activity WHERE board_id = @boardId AND id <=
         (SELECT id FROM activity WHERE board_id = @boardId ORDER BY id DESC LIMIT 1 OFFSET @keep)`,
    ).run({ boardId, keep: MAX_ROWS });
    return toEntry(db.prepare(`${SELECT_ENTRY} WHERE a.id = ?`).get(lastInsertRowid));
  })();
}

function listActivity(db, boardId) {
  return db.prepare(`${SELECT_ENTRY} WHERE a.board_id = ? ORDER BY a.id`).all(boardId).map(toEntry);
}

module.exports = { ACTIVITY_KINDS, logActivity, listActivity };

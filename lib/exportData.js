'use strict';

const { listLiveItems } = require('./items');
const { linksByAction } = require('./links');
const { listActivity } = require('./activity');
const { columnOf } = require('./geometry');
const { getBoard, listParticipants } = require('./boards');

const iso = (ms) => new Date(ms).toISOString();
const REF_PREFIX = { note: '#', action: 'A' };
const COLUMN_LABEL = {
  keep: 'Keep Doing',
  stop: 'Stop Doing',
  start: 'Start Doing',
  actions: 'Actions',
};

function participantNames(db, boardId) {
  const rows = db.prepare('SELECT id, name FROM participants WHERE board_id = ?').all(boardId);
  return new Map(rows.map((r) => [r.id, r.name]));
}

function buildItems(db, boardId) {
  const live = listLiveItems(db, boardId);
  const liveIds = new Set(live.map((item) => item.id));
  const names = participantNames(db, boardId);
  const byAction = linksByAction(db, boardId);
  return live.map((item) => ({
    kind: item.kind,
    ref: `${REF_PREFIX[item.kind]}${item.number}`,
    column: COLUMN_LABEL[columnOf(item)],
    text: item.text,
    author: names.get(item.author_id) ?? '',
    owner: item.owner,
    links: (byAction.get(item.id) ?? []).map((link) => ({
      ref: `#${link.number}`,
      deleted: !liveIds.has(link.noteId),
    })),
    createdAt: iso(item.created_at),
  }));
}

function buildActivity(db, boardId) {
  return listActivity(db, boardId).map((entry) => ({
    at: iso(entry.at),
    person: entry.actor.name,
    event: entry.kind,
    item: entry.ref,
    detail: entry.detail,
  }));
}

function buildExport(db, boardId, now) {
  const board = getBoard(db, boardId);
  return {
    board: {
      name: board.name,
      createdAt: iso(board.created_at),
      expiresAt: iso(board.expires_at),
      exportedAt: iso(now),
    },
    team: listParticipants(db, boardId).map((p) => ({
      name: p.name,
      colour: p.colour,
      facilitator: p.isFacilitator,
    })),
    items: buildItems(db, boardId),
    activity: buildActivity(db, boardId),
  };
}

module.exports = { buildExport };

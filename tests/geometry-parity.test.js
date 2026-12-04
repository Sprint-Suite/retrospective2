'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { GEOMETRY } = require('../lib/geometry');
const items = require('../lib/items');
const { openDb } = require('../lib/db');
const boards = require('../lib/boards');

const RENAMED = { boardWidth: 'width' };

test('the client BOARD equals the server GEOMETRY, key for key', async () => {
  const { BOARD } = await import('../public/js/board-state.js');
  const expected = Object.fromEntries(
    Object.entries(GEOMETRY).map(([key, value]) => [RENAMED[key] ?? key, value]),
  );
  assert.deepEqual(BOARD, expected);
});

function seedDeleted() {
  const db = openDb(':memory:');
  const now = 1_800_000_000_000;
  const board = { name: 'B', teamHash: 't', facilitatorHash: 'f', now };
  const { id: boardId } = boards.createBoard(db, board);
  const person = { boardId, tokenHash: 'tok', name: 'P', isFacilitator: false, now };
  const { id: authorId } = boards.addParticipant(db, person);
  const geometry = { x: 0, y: 0, ...GEOMETRY.standard };
  const made = ['note', 'action', 'note', 'note'].map((kind) =>
    items.createItem(db, { boardId, kind, authorId, geometry, now }),
  );
  const times = [now + 7, now + 7, now + 3, now + 9];
  made.forEach((item, i) => items.softDelete(db, item, times[i]));
  return { server: items.wireItems(db, boardId, items.listDeletedItems(db, boardId)), authorId };
}

test('restorable and listDeletedItems agree on same-millisecond and reversed deletions', async () => {
  const { restorable, initialState } = await import('../public/js/board-state.js');
  const { server, authorId } = seedDeleted();
  const state = initialState({
    participantId: authorId,
    board: { serverNow: 0 },
    team: [],
    revision: 0,
    items: [],
    deleted: server,
    activity: [],
    holds: [],
    edits: [],
  });
  assert.deepEqual(
    restorable(state).map((i) => i.id),
    server.map((i) => i.id),
  );
});

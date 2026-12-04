'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../lib/db');
const boards = require('../lib/boards');
const items = require('../lib/items');
const links = require('../lib/links');
const { logActivity } = require('../lib/activity');
const { GEOMETRY } = require('../lib/geometry');
const { buildExport } = require('../lib/exportData');
const { itemsCsv, activityCsv } = require('../lib/csv');

const NOW = 1_800_000_000_000;
const SECRET_TEXT = 'DELETED-NOTE-TEXT';

function setup() {
  const db = openDb(':memory:');
  const { id: boardId } = boards.createBoard(db, {
    name: 'Sprint 42',
    teamHash: 'TEAMHASH',
    facilitatorHash: 'FACHASH',
    now: NOW,
  });
  const join = (name, isFacilitator = false) =>
    boards.addParticipant(db, {
      boardId,
      tokenHash: `TOKENHASH-${name}`,
      name,
      isFacilitator,
      now: NOW,
    });
  const author = join('@x', true);
  const geometry = { x: 0, y: 0, ...GEOMETRY.standard };
  const make = (kind, text = '') => {
    const item = items.createItem(db, { boardId, kind, authorId: author.id, geometry, now: NOW });
    if (text) items.setText(db, item, text);
    return item;
  };
  return { db, boardId, author, join, make };
}

function fixture() {
  const ctx = setup();
  const { db, boardId, make, author } = ctx;
  const n1 = make('note', 'live note');
  const n2 = make('note', SECRET_TEXT);
  const n3 = make('note', SECRET_TEXT);
  const action = make('action', 'do it');
  items.setOwner(db, action, '=cmd');
  for (const n of [n1, n2, n3]) links.addLink(db, action, n, NOW);
  items.softDelete(db, n2, NOW + 1);
  items.softDelete(db, n3, NOW + 2);
  items.purgeOldestDeleted(db, boardId, 1);
  logActivity(db, {
    boardId,
    actorId: author.id,
    kind: 'removed',
    detail: { name: '=evil, x' },
    now: NOW,
  });
  return { ...ctx, n1, action };
}

test('the export holds live items only, with links reduced to ref and deleted', () => {
  const { db, boardId } = fixture();
  const exp = buildExport(db, boardId, NOW + 10);
  assert.deepEqual(
    exp.items.map((i) => i.ref),
    ['#1', 'A1'],
  );
  assert.deepEqual(exp.items[1].links, [
    { ref: '#1', deleted: false },
    { ref: '#2', deleted: true },
    { ref: '#3', deleted: true },
  ]);
});

test('items carry their column as its display label', () => {
  const { db, boardId, make } = setup();
  for (const column of [0, 1, 2, 3]) {
    const note = make('note', 'n');
    items.setGeometry(db, note, { ...note, x: column * GEOMETRY.columnWidth });
  }
  assert.deepEqual(
    buildExport(db, boardId, NOW).items.map((i) => i.column),
    ['Keep Doing', 'Stop Doing', 'Start Doing', 'Actions'],
  );
});

test('a deleted note text appears in no output', () => {
  const { db, boardId } = fixture();
  const exp = buildExport(db, boardId, NOW);
  for (const out of [itemsCsv(exp), activityCsv(exp), JSON.stringify(exp)]) {
    assert.ok(!out.includes(SECRET_TEXT));
  }
});

test('JSON carries no hash, token or id', () => {
  const { db, boardId, author, n1 } = fixture();
  const json = JSON.stringify(buildExport(db, boardId, NOW));
  for (const secret of ['TEAMHASH', 'FACHASH', 'TOKENHASH', author.id, n1.id, boardId]) {
    assert.ok(!json.includes(secret), secret);
  }
});

test('itemsCsv neutralises the owner and marks deleted links', () => {
  const { db, boardId } = fixture();
  const lines = itemsCsv(buildExport(db, boardId, NOW)).split('\r\n');
  assert.equal(lines[0], '﻿Type,#,Column,Text,Author,Owner,Linked notes,Created');
  assert.equal(
    lines[2],
    `Action,A1,Keep Doing,do it,'@x,'=cmd,#1; #2 (deleted); #3 (deleted),${new Date(NOW).toISOString()}`,
  );
});

test('activityCsv neutralises person and detail values and quotes after the apostrophe', () => {
  const { db, boardId } = fixture();
  const lines = activityCsv(buildExport(db, boardId, NOW)).split('\r\n');
  assert.equal(lines[1], `${new Date(NOW).toISOString()},'@x,removed,,"name: '=evil, x"`);
});

test('team lists current participants only, with the facilitator flag', () => {
  const { db, boardId, join } = fixture();
  const gone = join('Gone');
  db.prepare('UPDATE participants SET removed = 1 WHERE id = ?').run(gone.id);
  const { team } = buildExport(db, boardId, NOW);
  assert.deepEqual(
    team.map((t) => [t.name, t.facilitator]),
    [['@x', true]],
  );
});

test('a removed author still names their items', () => {
  const { db, boardId, author } = fixture();
  db.prepare('UPDATE participants SET removed = 1 WHERE id = ?').run(author.id);
  const exp = buildExport(db, boardId, NOW);
  assert.equal(exp.items[0].author, '@x');
  assert.equal(exp.team.length, 0);
});

test('board metadata is ISO 8601 UTC', () => {
  const { db, boardId } = fixture();
  const { board } = buildExport(db, boardId, NOW + 5);
  assert.equal(board.createdAt, new Date(NOW).toISOString());
  assert.equal(board.exportedAt, new Date(NOW + 5).toISOString());
  assert.equal(board.name, 'Sprint 42');
});

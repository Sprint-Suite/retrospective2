'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../lib/db');
const boards = require('../lib/boards');
const items = require('../lib/items');
const links = require('../lib/links');
const { GEOMETRY } = require('../lib/geometry');

const NOW = 1_800_000_000_000;

function setup() {
  const db = openDb(':memory:');
  const board = { name: 'B', teamHash: 't', facilitatorHash: 'f', now: NOW };
  const { id: boardId } = boards.createBoard(db, board);
  const person = { boardId, tokenHash: 'tok', name: 'P', isFacilitator: false, now: NOW };
  const { id: authorId } = boards.addParticipant(db, person);
  const geometry = { x: 0, y: 0, ...GEOMETRY.standard };
  const make = (kind) => items.createItem(db, { boardId, kind, authorId, geometry, now: NOW });
  return { db, boardId, make };
}

test('addLink returns false when the pair is already linked', () => {
  const { db, make } = setup();
  const action = make('action');
  const note = make('note');
  assert.equal(links.addLink(db, action, note, NOW), true);
  assert.equal(links.addLink(db, action, note, NOW + 1), false);
  assert.equal(links.countLinks(db, action.id), 1);
});

test('linksOf lists notes by creation time; removeLink reports whether one went', () => {
  const { db, make } = setup();
  const action = make('action');
  const [a, b] = [make('note'), make('note')];
  links.addLink(db, action, b, NOW);
  links.addLink(db, action, a, NOW + 1);
  assert.deepEqual(links.linksOf(db, action.id), [
    { noteId: b.id, number: 2 },
    { noteId: a.id, number: 1 },
  ]);
  assert.equal(links.removeLink(db, action.id, b.id), true);
  assert.equal(links.removeLink(db, action.id, b.id), false);
  assert.equal(links.countLinks(db, action.id), 1);
});

test('deleting an action cascades its links', () => {
  const { db, make } = setup();
  const action = make('action');
  links.addLink(db, action, make('note'), NOW);
  db.prepare('DELETE FROM items WHERE id = ?').run(action.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM links').get().n, 0);
});

test('a purged note leaves its link and note number behind', () => {
  const { db, make } = setup();
  const action = make('action');
  const note = make('note');
  links.addLink(db, action, note, NOW);
  db.prepare('DELETE FROM items WHERE id = ?').run(note.id);
  assert.deepEqual(links.linksOf(db, action.id), [{ noteId: note.id, number: 1 }]);
});

test('linksByAction groups every link on a board by action', () => {
  const { db, boardId, make } = setup();
  const [one, two] = [make('action'), make('action')];
  const note = make('note');
  links.addLink(db, one, note, NOW);
  const map = links.linksByAction(db, boardId);
  assert.deepEqual(map.get(one.id), [{ noteId: note.id, number: 1 }]);
  assert.equal(map.has(two.id), false);
});

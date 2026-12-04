'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { tidyLayout, clearTidyUndo } = require('../lib/tidy');
const { GEOMETRY } = require('../lib/geometry');
const { openDb } = require('../lib/db');
const { createBoard } = require('../lib/boards');

const note = (id, x, y, { w, h } = { w: 180, h: 130 }) => ({ id, x, y, w, h });

test('three notes in Keep are placed by creation order', () => {
  const items = [note('a', 300, 300), note('b', 20, 20), note('c', 100, 500)];
  assert.deepEqual(tidyLayout(items), [note('a', 13, 72), note('b', 207, 72), note('c', 13, 218)]);
});

test('columns lay out independently and notes are resized to standard', () => {
  const [moved] = tidyLayout([note('a', 820, 10, { w: 300, h: 200 })]);
  assert.deepEqual(moved, note('a', 813, 72));
});

test('150 items in one column stay inside maxHeight', () => {
  const items = Array.from({ length: 150 }, (_, i) => note(`i${i}`, 10, 10));
  const last = tidyLayout(items).at(-1);
  assert.equal(last.y, 72 + 74 * 146);
  assert.ok(last.y + last.h <= GEOMETRY.maxHeight);
});

test('an item already at its slot is omitted', () => {
  const items = [note('a', 13, 72), note('b', 400, 10)];
  assert.deepEqual(
    tidyLayout(items).map((m) => m.id),
    ['b'],
  );
});

test('interleaved Keep and Stop notes each fill their own column from slot 0', () => {
  const keep = (id) => note(id, 50, 300);
  const stop = (id) => note(id, 450, 300);
  const items = [stop('s1'), keep('k1'), stop('s2'), keep('k2'), stop('s3')];
  assert.deepEqual(tidyLayout(items), [
    note('s1', 413, 72),
    note('k1', 13, 72),
    note('s2', 607, 72),
    note('k2', 207, 72),
    note('s3', 413, 218),
  ]);
});

test('an omitted item at slot 0 still counts, so the next one takes slot 1', () => {
  const items = [note('a', 13, 72), note('x', 450, 10), note('b', 50, 300)];
  assert.deepEqual(tidyLayout(items), [note('x', 413, 72), note('b', 207, 72)]);
});

test('clearTidyUndo reports whether there was an undo', () => {
  const db = openDb(':memory:');
  const { id } = createBoard(db, { name: 'B', teamHash: 'a', facilitatorHash: 'b', now: 1 });
  assert.equal(clearTidyUndo(db, id), false);
  db.prepare('UPDATE boards SET tidy_undo = ? WHERE id = ?').run('[]', id);
  assert.equal(clearTidyUndo(db, id), true);
  assert.equal(clearTidyUndo(db, id), false);
  db.close();
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../lib/db');
const boards = require('../lib/boards');
const { Leases } = require('../lib/ws/leases');
const { mutate } = require('../lib/ws/mutate');

const conn = (boardId, participantId) => ({ session: { boardId, participantId } });
const A = conn('board-a', 'p1');
const B = conn('board-a', 'p2');
const OTHER = conn('board-b', 'p3');

test('a second conn is refused; the same conn renews', () => {
  const leases = new Leases(1000);
  assert.equal(leases.acquire(A, 'i1', 0), true);
  assert.equal(leases.acquire(B, 'i1', 10), false);
  assert.equal(leases.holder('i1'), A);
  assert.equal(leases.acquire(A, 'i1', 500), true);
  assert.deepEqual(leases.expire(1000), []);
  assert.equal(leases.renew(A, 'i1', 900), true);
  assert.equal(leases.renew(B, 'i1', 900), false);
  assert.equal(leases.renew(B, 'i2', 900), false);
  assert.deepEqual(leases.expire(1899), []);
});

test('expire at until returns the record, and never earlier', () => {
  const leases = new Leases(1000);
  leases.acquire(A, 'i1', 0);
  assert.deepEqual(leases.expire(999), []);
  assert.equal(leases.holder('i1'), A, 'methods never expire lazily');
  const [record] = leases.expire(1000);
  assert.deepEqual(record, { boardId: 'board-a', itemId: 'i1', conn: A, by: 'p1', until: 1000 });
  assert.equal(leases.holder('i1'), null);
});

test('expire then another conn acquiring returns the old record and grants the new', () => {
  const leases = new Leases(1000);
  leases.acquire(A, 'i1', 0);
  assert.equal(leases.acquire(B, 'i1', 1500), false, 'a lapsed lease still blocks until expire');
  const expired = leases.expire(1500);
  assert.equal(leases.acquire(B, 'i1', 1500), true);
  assert.deepEqual(
    expired.map((r) => r.by),
    ['p1'],
  );
  assert.equal(leases.holder('i1'), B);
});

test('releaseConn returns only that conn records', () => {
  const leases = new Leases(1000);
  leases.acquire(A, 'i1', 0);
  leases.acquire(A, 'i2', 0);
  leases.acquire(B, 'i3', 0);
  const released = leases.releaseConn(A);
  assert.deepEqual(released.map((r) => r.itemId).sort(), ['i1', 'i2']);
  assert.equal(leases.holder('i3'), B);
  assert.deepEqual(leases.releaseConn(A), []);
});

test('release returns the record once, then null', () => {
  const leases = new Leases(1000);
  leases.acquire(A, 'i1', 0);
  assert.equal(leases.release('i1').itemId, 'i1');
  assert.equal(leases.release('i1'), null);
});

test('snapshots never mix boards', () => {
  const leases = new Leases(1000);
  leases.acquire(A, 'i1', 0);
  leases.acquire(OTHER, 'i2', 0);
  assert.deepEqual(leases.snapshot('board-a'), [{ itemId: 'i1', by: 'p1' }]);
  assert.deepEqual(leases.snapshot('board-b'), [{ itemId: 'i2', by: 'p3' }]);
  assert.deepEqual(leases.snapshot('board-c'), []);
});

function mutateSetup() {
  const db = openDb(':memory:');
  const { id } = boards.createBoard(db, { name: 'B', teamHash: 't', facilitatorHash: 'f', now: 1 });
  const ctx = { db };
  const revision = () => boards.getBoard(db, id).revision;
  const rename = (name) => db.prepare('UPDATE boards SET name = ? WHERE id = ?').run(name, id);
  return { ctx, id, revision, rename, name: () => boards.getBoard(db, id).name };
}

test('mutate bumps the revision by exactly one and returns the result', () => {
  const { ctx, id, revision, rename, name } = mutateSetup();
  const out = mutate(ctx, id, () => {
    rename('C');
    return 7;
  });
  assert.deepEqual(out, { rev: 1, result: 7 });
  assert.equal(name(), 'C');
  assert.deepEqual(
    mutate(ctx, id, () => 'x'),
    { rev: 2, result: 'x' },
  );
  assert.equal(revision(), 2);
});

test('mutate rolls back the change and the revision when fn throws', () => {
  const { ctx, id, revision, rename, name } = mutateSetup();
  assert.throws(() =>
    mutate(ctx, id, () => {
      rename('Changed');
      throw new Error('fail');
    }),
  );
  assert.equal(name(), 'B');
  assert.equal(revision(), 0);
});

test('mutate refuses an async fn and rolls it back', () => {
  const { ctx, id, revision, rename, name } = mutateSetup();
  assert.throws(
    () =>
      mutate(ctx, id, () => {
        rename('Changed');
        return Promise.reject(new Error('later'));
      }),
    /synchronous/,
  );
  assert.equal(name(), 'B');
  assert.equal(revision(), 0);
});

test('mutate on a missing board throws', () => {
  const { ctx } = mutateSetup();
  assert.throws(() => mutate(ctx, 'nope', () => 1));
});

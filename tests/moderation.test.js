'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../lib/db');
const boards = require('../lib/boards');
const { hashSecret, matchesHash } = require('../lib/secrets');
const moderation = require('../lib/moderation');

const NOW = 1_800_000_000_000;

function setup() {
  const db = openDb(':memory:');
  const { id } = boards.createBoard(db, {
    name: 'Sprint 1',
    teamHash: hashSecret('t'),
    facilitatorHash: hashSecret('f'),
    now: NOW,
  });
  const join = (name, isFacilitator = false) =>
    boards.addParticipant(db, {
      boardId: id,
      tokenHash: `tok-${name}`,
      name,
      isFacilitator,
      now: NOW,
    }).id;
  return { db, boardId: id, join, board: () => boards.getBoard(db, id) };
}

test('removing a member marks them removed and reports their name', () => {
  const { db, boardId, join } = setup();
  const m = join('Mo');
  assert.deepEqual(moderation.removeParticipant(db, boardId, m), {
    wasFacilitator: false,
    name: 'Mo',
  });
  assert.equal(boards.findParticipantByToken(db, boardId, 'tok-Mo'), null);
  assert.equal(moderation.removeParticipant(db, boardId, m), null);
});

test('removing someone unknown or on another board returns null', () => {
  const { db, boardId } = setup();
  const other = setup();
  const stranger = other.join('Zed');
  assert.equal(moderation.removeParticipant(db, boardId, 'x'.repeat(22)), null);
  assert.equal(moderation.removeParticipant(db, boardId, stranger), null);
});

test('isFacilitator is false for a removed facilitator', () => {
  const { db, boardId, join } = setup();
  const f = join('Fay', true);
  assert.equal(boards.isFacilitator(db, f), true);
  assert.deepEqual(moderation.removeParticipant(db, boardId, f), {
    wasFacilitator: true,
    name: 'Fay',
  });
  assert.equal(boards.isFacilitator(db, f), false);
});

test('rotateFacilitator bumps the generation and re-stamps only the kept ids', () => {
  const { db, boardId, join, board } = setup();
  const a = join('Ann', true);
  const b = join('Bo', true);
  const secret = moderation.rotateFacilitator(db, boardId, [a]);
  assert.equal(board().facilitator_gen, 2);
  assert.ok(matchesHash(secret, board().facilitator_hash));
  assert.equal(matchesHash('f', board().facilitator_hash), false);
  assert.equal(boards.isFacilitator(db, a), true);
  assert.equal(boards.isFacilitator(db, b), false);
});

test('lockBoard locks, retires the team secret and bumps team_gen once', () => {
  const { db, boardId, board } = setup();
  assert.equal(moderation.lockBoard(db, boardId), true);
  assert.equal(board().locked, 1);
  assert.equal(board().team_gen, 2);
  assert.equal(matchesHash('t', board().team_hash), false);
  assert.equal(moderation.lockBoard(db, boardId), false);
  assert.equal(board().team_gen, 2);
});

test('issueTeamSecret replaces the team secret and bumps team_gen', () => {
  const { db, boardId, board } = setup();
  const secret = moderation.issueTeamSecret(db, boardId);
  assert.ok(matchesHash(secret, board().team_hash));
  assert.equal(board().team_gen, 2);
});

test('facilitatorIds lists current, non-removed facilitators', () => {
  const { db, boardId, join } = setup();
  const a = join('Ann', true);
  const b = join('Bo', true);
  join('Mo');
  moderation.removeParticipant(db, boardId, b);
  assert.deepEqual(moderation.facilitatorIds(db, boardId), [a]);
});

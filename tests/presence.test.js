'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../lib/db');
const { Presence } = require('../lib/ws/presence');
const { admitHello } = require('../lib/ws/hello');
const { makeBoard } = require('./helpers/wsHarness');

const OPEN = 1;
const CLOSING = 2;
const socket = (readyState = OPEN) => ({ OPEN, readyState });

test('counts ignore sockets that are not open', () => {
  const presence = new Presence();
  const live = socket();
  presence.add('b', 'p', live);
  presence.add('b', 'p', socket(CLOSING));
  presence.add('b', 'q', socket(CLOSING));
  assert.equal(presence.socketCount('b', 'p'), 1);
  assert.equal(presence.isOnline('b', 'p'), true);
  assert.equal(presence.isOnline('b', 'q'), false);
  assert.equal(presence.onlineCount('b'), 1);
  assert.equal(presence.boardSockets('b').length, 3);
});

function rejoin(closing) {
  const db = openDb(':memory:');
  const clock = { t: Date.now() };
  const board = makeBoard(db, clock);
  const presence = new Presence();
  [socket(), socket(), socket(closing)].forEach((ws) =>
    presence.add(board.id, board.creatorId, ws),
  );
  const msg = { type: 'hello', boardId: board.id, participantToken: board.creatorToken };
  const result = admitHello({ db, presence, now: () => clock.t }, msg);
  db.close();
  return result;
}

test('a participant with a closing socket among three is admitted a fourth', () => {
  assert.equal(rejoin(CLOSING).error, undefined);
});

test('a participant with three open sockets is refused a fourth', () => {
  assert.equal(rejoin(OPEN).error, 'too_many_sockets');
});

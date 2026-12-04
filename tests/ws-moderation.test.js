'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { listActivity } = require('../lib/activity');
const { getItem } = require('../lib/items');
const { isFacilitator, getBoard } = require('../lib/boards');
const { matchesHash } = require('../lib/secrets');
const {
  startServer,
  makeBoard,
  hello,
  joinBoard,
  nextOfType,
  collectUntil,
  seedItems,
  rawClient,
  spy,
  sync,
  refusedWith,
} = require('./helpers/wsHarness');

let env;
test.beforeEach(async () => {
  env = await startServer();
});
test.afterEach(() => env.stop());

const types = (seen) => seen.map((m) => m.type);

async function assertNoSecrets(client, seen) {
  await sync(client);
  assert.equal(seen.includes('secrets'), false);
}

async function room() {
  const board = makeBoard(env.db, env.clock);
  const a = await joinBoard(env, board, { as: 'facilitator', name: 'Ann' });
  const m = await joinBoard(env, board, { name: 'Mo' });
  await sync(a);
  return { board, a, m };
}

const rejoin = (board, token) => hello(env.url, { boardId: board.id, participantToken: token });

test('removing a member releases their hold, closes them and keeps their notes', async () => {
  const { board, a, m } = await room();
  const [note] = seedItems(env, board, 1, { authorId: m.id });
  m.send({ type: 'hold', itemId: note.id });
  await nextOfType(m, 'held');
  a.send({ type: 'remove_participant', participantId: m.id, ref: 'x1' });
  const seen = await collectUntil(m, 'error');
  assert.ok(types(seen).includes('released'));
  assert.equal(seen.at(-1).code, 'removed');
  assert.equal(await m.closed, 1008);
  assert.equal(types(seen).includes('secrets'), false);
  const team = await nextOfType(a, 'team');
  assert.equal(team.ref, 'x1');
  assert.equal(
    team.team.some((p) => p.id === m.id),
    false,
  );
  const { entry } = await nextOfType(a, 'activity');
  assert.equal(entry.kind, 'removed');
  assert.deepEqual(entry.detail, { name: 'Mo' });
  assert.notEqual(getItem(env.db, board.id, note.id), null);
  const { reply } = await rejoin(board, m.welcome.participantToken);
  assert.deepEqual(reply, { type: 'error', code: 'invalid' });
});

test('a facilitator cannot remove themself; unknown people are gone; members are forbidden', async () => {
  const { a, m } = await room();
  await refusedWith(a, { type: 'remove_participant', participantId: a.id }, 'forbidden');
  await refusedWith(a, { type: 'remove_participant', participantId: 'z'.repeat(22) }, 'gone');
  await refusedWith(m, { type: 'remove_participant', participantId: a.id }, 'forbidden');
  assert.equal(isFacilitator(env.db, a.id), true);
});

test('removing facilitator B sends a new facilitator secret to A and C only', async () => {
  const { board, a, m } = await room();
  const mSeen = spy(m);
  const b = await joinBoard(env, board, { as: 'facilitator', name: 'Bo' });
  const c = await joinBoard(env, board, { as: 'facilitator', name: 'Cy' });
  a.send({ type: 'remove_participant', participantId: b.id, ref: 'x1' });
  const bSeen = await collectUntil(b, 'error');
  assert.equal(types(bSeen).includes('secrets'), false);
  const forA = await nextOfType(a, 'secrets');
  const forC = await nextOfType(c, 'secrets');
  assert.equal(forA.facilitatorSecret, forC.facilitatorSecret);
  assert.deepEqual(forA.linkGen, { team: 1, facilitator: 2 });
  assert.equal(isFacilitator(env.db, a.id), true);
  assert.equal(isFacilitator(env.db, c.id), true);
  await assertNoSecrets(m, mSeen);
  const old = await hello(env.url, {
    boardId: board.id,
    facilitatorSecret: board.facilitator,
    name: 'Z',
  });
  assert.deepEqual(old.reply, { type: 'error', code: 'invalid' });
  const fresh = await hello(env.url, {
    boardId: board.id,
    facilitatorSecret: forA.facilitatorSecret,
    name: 'New',
  });
  assert.equal(fresh.reply.type, 'welcome');
});

test('regenerate gives the requester the new secret and ends the other facilitator', async () => {
  const { board, a, m } = await room();
  const mSeen = spy(m);
  const b = await joinBoard(env, board, { as: 'facilitator', name: 'Bo' });
  const [note] = seedItems(env, board, 1);
  b.send({ type: 'edit_start', itemId: note.id });
  await nextOfType(b, 'editing');
  a.send({ type: 'regenerate_facilitator', ref: 'g1' });
  const forA = await nextOfType(a, 'secrets');
  assert.equal(forA.ref, 'g1');
  assert.deepEqual(forA.linkGen, { team: 1, facilitator: 2 });
  const bSeen = await collectUntil(b, 'error');
  assert.ok(types(bSeen).includes('edit_ended'));
  assert.equal(bSeen.at(-1).code, 'role_revoked');
  assert.equal(types(bSeen).includes('secrets'), false);
  assert.equal(await b.closed, 1008);
  await assertNoSecrets(m, mSeen);
  assert.ok(mSeen.includes('edit_ended'));
  assert.equal(getBoard(env.db, board.id).facilitator_gen, 2);
  const back = await rejoin(board, b.welcome.participantToken);
  assert.equal(back.reply.type, 'welcome');
  assert.equal(back.reply.team.find((p) => p.id === b.id).isFacilitator, false);
  const old = await hello(env.url, {
    boardId: board.id,
    facilitatorSecret: board.facilitator,
    name: 'Z',
  });
  assert.deepEqual(old.reply, { type: 'error', code: 'invalid' });
});

test('a members regenerate is forbidden', async () => {
  const { board, m } = await room();
  await refusedWith(m, { type: 'regenerate_facilitator' }, 'forbidden');
  assert.equal(getBoard(env.db, board.id).facilitator_gen, 1);
});

// A hold taken before the removal is released by it; one arriving after is dropped.
test('a removed facilitators second socket can change nothing and gets no secrets', async () => {
  const { board, a } = await room();
  const b = await joinBoard(env, board, { as: 'facilitator', name: 'Bo' });
  const [note] = seedItems(env, board, 1);
  const raw = rawClient(env.url);
  raw.socket.on('error', () => {});
  await raw.upgraded;
  const rejoinMsg = {
    type: 'hello',
    boardId: board.id,
    participantToken: b.welcome.participantToken,
  };
  raw.sendText(JSON.stringify(rejoinMsg));
  await raw.until('welcome');
  a.send({ type: 'remove_participant', participantId: b.id, ref: 'x1' });
  raw.sendText(JSON.stringify({ type: 'hold', itemId: note.id }));
  await raw.closed;
  const bSeen = await collectUntil(b, 'error');
  assert.equal(types(bSeen).includes('secrets'), false);
  assert.equal(raw.received().includes('secrets'), false);
  a.send({ type: 'hold', itemId: note.id, ref: 'h1' });
  const answer = await nextOfType(a, 'held').catch(() => null);
  assert.equal(answer?.ref, 'h1');
});

// The bad frame closes the socket while the hold behind it, in the same chunk, is still
// being read: only the closing-socket check stops it.
test('a frame read after its socket started closing changes nothing', async () => {
  const { board, a } = await room();
  const [note] = seedItems(env, board, 1);
  const raw = rawClient(env.url);
  raw.socket.on('error', () => {});
  await raw.upgraded;
  raw.sendText(
    JSON.stringify({ type: 'hello', boardId: board.id, teamSecret: board.team, name: 'Raw' }),
  );
  await raw.until('welcome');
  raw.sendTexts(['{"type":"bogus"}', JSON.stringify({ type: 'hold', itemId: note.id })]);
  await raw.closed;
  a.send({ type: 'hold', itemId: note.id, ref: 'h1' });
  const answer = await nextOfType(a, 'held').catch(() => null);
  assert.equal(answer?.ref, 'h1');
});

// A facilitator on a raw socket: its frames are written at once, uncompressed.
async function rawFacilitator(board, name) {
  const raw = rawClient(env.url);
  raw.socket.on('error', () => {});
  await raw.upgraded;
  const hi = { type: 'hello', boardId: board.id, facilitatorSecret: board.facilitator, name };
  raw.sendText(JSON.stringify(hi));
  await raw.until('"type":"welcome"');
  const [, id] = /"participantId":"([\w-]{22})"/.exec(raw.received().toString());
  return Object.assign(raw, { id, text: () => raw.received().toString() });
}

// Both frames are written before either is answered; the one the server reads first wins,
// and the loser's socket is gone before its frame is handled.
async function race(board, frames) {
  const a = await rawFacilitator(board, 'Al');
  const b = await rawFacilitator(board, 'Bea');
  a.sendText(JSON.stringify(frames.a(b)));
  b.sendText(JSON.stringify(frames.b(a)));
  const loser = await Promise.race([a.closed.then(() => a), b.closed.then(() => b)]);
  return { a, b, loser, winner: loser === a ? b : a };
}

const isRemoved = (id) =>
  env.db.prepare('SELECT removed FROM participants WHERE id = ?').get(id).removed === 1;
const removals = (board) => listActivity(env.db, board.id).filter((e) => e.kind === 'removed');

test('two facilitators removing each other at once: exactly one survives', async () => {
  const board = makeBoard(env.db, env.clock);
  const remove = (other) => ({ type: 'remove_participant', participantId: other.id, ref: 'r1' });
  const { winner, loser } = await race(board, { a: remove, b: remove });
  await winner.until('"ref":"r1"');
  assert.ok(loser.text().includes('"code":"removed"'));
  assert.equal(isFacilitator(env.db, winner.id), true);
  assert.equal(isFacilitator(env.db, loser.id), false);
  assert.deepEqual([isRemoved(winner.id), isRemoved(loser.id)], [false, true]);
  assert.equal(removals(board).length, 1);
  assert.equal(getBoard(env.db, board.id).facilitator_gen, 2);
});

test('remove racing regenerate: whichever commits first wins, and the other changes nothing', async () => {
  const board = makeBoard(env.db, env.clock);
  const { a, b, winner, loser } = await race(board, {
    a: (other) => ({ type: 'remove_participant', participantId: other.id, ref: 'r1' }),
    b: () => ({ type: 'regenerate_facilitator', ref: 'r1' }),
  });
  await winner.until('"type":"secrets"');
  await winner.until('"ref":"r1"');
  const [, secret] = /"facilitatorSecret":"([\w-]{43})"/.exec(winner.text());
  const after = getBoard(env.db, board.id);
  assert.equal(after.facilitator_gen, 2);
  assert.equal(matchesHash(secret, after.facilitator_hash), true);
  assert.deepEqual(
    [winner, loser].map((c) => isFacilitator(env.db, c.id)),
    [true, false],
  );
  const removedB = winner === a;
  assert.ok(loser.text().includes(removedB ? '"code":"removed"' : '"code":"role_revoked"'));
  assert.deepEqual([isRemoved(a.id), isRemoved(b.id)], [false, removedB]);
  assert.equal(removals(board).length, removedB ? 1 : 0);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { listActivity } = require('../lib/activity');
const { getItem } = require('../lib/items');
const { isFacilitator, getBoard } = require('../lib/boards');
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

// The raw socket ignores the close frame, so its frame really is sent after the removal.
test('a removed facilitators second socket can change nothing and gets no secrets', async () => {
  const { board, a } = await room();
  const b = await joinBoard(env, board, { as: 'facilitator', name: 'Bo' });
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
  await nextOfType(a, 'secrets');
  raw.sendText(JSON.stringify({ type: 'lock' }));
  await raw.closed;
  const bSeen = await collectUntil(b, 'error');
  assert.equal(types(bSeen).includes('secrets'), false);
  assert.equal(raw.received().includes('secrets'), false);
  assert.equal(getBoard(env.db, board.id).locked, 0);
  const kinds = listActivity(env.db, board.id).map((e) => e.kind);
  assert.equal(kinds.includes('locked'), false);
});

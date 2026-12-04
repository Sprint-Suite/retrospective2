'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getBoard } = require('../lib/boards');
const { listActivity } = require('../lib/activity');
const {
  startServer,
  makeBoard,
  hello,
  joinBoard,
  nextOfType,
  collectUntil,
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

async function room() {
  const board = makeBoard(env.db, env.clock);
  const a = await joinBoard(env, board, { as: 'facilitator', name: 'Ann' });
  const b = await joinBoard(env, board, { as: 'facilitator', name: 'Bo' });
  const m = await joinBoard(env, board, { name: 'Mo' });
  const mSeen = spy(m);
  await Promise.all([sync(a), sync(b)]);
  return { board, a, b, m, mSeen };
}

async function lock(a) {
  a.send({ type: 'lock', ref: 'l1' });
  return collectUntil(a, 'activity');
}

async function share(a, teamGen = 2) {
  a.send({ type: 'share', ref: 's1', teamGen });
  return collectUntil(a, 'activity');
}

async function checkLinks(client, secrets) {
  client.send({ type: 'check_links', ref: 'c1', ...secrets });
  return nextOfType(client, 'links_checked');
}

test('lock sends facilitators a null team secret, then the locked board, then locked', async () => {
  const { board, a, b, m, mSeen } = await room();
  const seen = await lock(a);
  assert.deepEqual(types(seen), ['secrets', 'board', 'activity']);
  assert.deepEqual(seen[0], {
    type: 'secrets',
    teamSecret: null,
    linkGen: { team: 2, facilitator: 1 },
    ref: 'l1',
  });
  assert.equal(seen[1].board.locked, true);
  assert.equal(seen[2].entry.kind, 'locked');
  const forB = await nextOfType(b, 'secrets');
  assert.equal(forB.teamSecret, null);
  assert.equal(forB.ref, undefined);
  assert.equal((await nextOfType(m, 'board')).board.locked, true);
  await nextOfType(m, 'activity');
  assert.equal(mSeen.includes('secrets'), false);
  const old = await hello(env.url, { boardId: board.id, teamSecret: board.team, name: 'Z' });
  assert.deepEqual(old.reply, { type: 'error', code: 'locked' });
});

test('locking a locked board is refused already_locked', async () => {
  const { board, a } = await room();
  await lock(a);
  await refusedWith(a, { type: 'lock' }, 'already_locked');
  assert.equal(getBoard(env.db, board.id).team_gen, 2);
});

test('share on a locked board issues a team secret to every facilitator', async () => {
  const { board, a, b, m, mSeen } = await room();
  await lock(a);
  await nextOfType(b, 'activity');
  const seen = await share(a);
  assert.deepEqual(types(seen), ['secrets', 'board', 'activity']);
  const { teamSecret, linkGen, ref } = seen[0];
  assert.equal(ref, 's1');
  assert.deepEqual(linkGen, { team: 3, facilitator: 1 });
  assert.equal(seen[1].board.locked, true);
  assert.equal(seen[2].entry.kind, 'link_issued');
  assert.equal((await nextOfType(b, 'secrets')).teamSecret, teamSecret);
  await nextOfType(m, 'activity');
  await nextOfType(m, 'activity');
  assert.equal(mSeen.includes('secrets'), false);
  const fresh = await hello(env.url, { boardId: board.id, teamSecret, name: 'Newt' });
  assert.equal(fresh.reply.type, 'welcome');
});

test('share on an unlocked board is refused not_locked', async () => {
  const { board, a } = await room();
  await refusedWith(a, { type: 'share', teamGen: 1 }, 'not_locked');
  assert.equal(getBoard(env.db, board.id).team_gen, 1);
});

test('check_links compares each secret sent with the current one and changes nothing', async () => {
  const { board, a } = await room();
  await lock(a);
  const seen = await share(a);
  const { teamSecret } = seen[0];
  const before = getBoard(env.db, board.id);
  assert.deepEqual(await checkLinks(a, { teamSecret: board.team }), {
    type: 'links_checked',
    team: false,
    facilitator: null,
    linkGen: { team: 3, facilitator: 1 },
    ref: 'c1',
  });
  const now = await checkLinks(a, { teamSecret, facilitatorSecret: board.facilitator });
  assert.equal(now.team, true);
  assert.equal(now.facilitator, true);
  assert.deepEqual(getBoard(env.db, board.id), before);
});

test('members may not lock, share or check links', async () => {
  const { board, m, mSeen } = await room();
  await refusedWith(m, { type: 'lock' }, 'forbidden');
  await refusedWith(m, { type: 'share', teamGen: 1 }, 'forbidden');
  await refusedWith(m, { type: 'check_links', teamSecret: board.team }, 'forbidden');
  assert.equal(getBoard(env.db, board.id).locked, 0);
  assert.equal(mSeen.includes('links_checked'), false);
});

// The replies echoing each of refs, from one socket; other events are skipped.
async function answers(client, refs) {
  const got = {};
  while (Object.keys(got).length < refs.length) {
    const msg = await client.next();
    if (refs.includes(msg.ref)) got[msg.ref] = msg;
  }
  return got;
}

// Both frames name the team generation each sender last saw, so whichever the server reads
// first issues the link and the other is refused stale.
async function racedShares(first, second) {
  first.send({ type: 'share', ref: 'p1', teamGen: 2 });
  second.send({ type: 'share', ref: 'p2', teamGen: 2 });
  const replies =
    first === second
      ? await answers(first, ['p1', 'p2'])
      : { ...(await answers(first, ['p1'])), ...(await answers(second, ['p2'])) };
  const all = Object.values(replies);
  return {
    issued: all.filter((m) => m.type === 'secrets'),
    refused: all.filter((m) => m.type === 'refused'),
  };
}

function assertOneIssued(board, issued, refused) {
  assert.equal(issued.length, 1);
  assert.equal(refused.length, 1);
  assert.notEqual(issued[0].ref, refused[0].ref);
  assert.deepEqual(refused[0], {
    type: 'refused',
    code: 'stale',
    ref: refused[0].ref,
    linkGen: { team: 3, facilitator: 1 },
  });
  assert.equal(getBoard(env.db, board.id).team_gen, 3);
}

test('two facilitators sharing from the same generation issue exactly one link', async () => {
  const { board, a, b } = await room();
  await lock(a);
  await nextOfType(b, 'activity');
  const { issued, refused } = await racedShares(a, b);
  assertOneIssued(board, issued, refused);
  const kinds = listActivity(env.db, board.id).map((e) => e.kind);
  assert.equal(kinds.filter((k) => k === 'link_issued').length, 1);
  const fresh = await hello(env.url, {
    boardId: board.id,
    teamSecret: issued[0].teamSecret,
    name: 'Newt',
  });
  assert.equal(fresh.reply.type, 'welcome');
});

test('a duplicate share from one facilitator issues one link and refuses the repeat', async () => {
  const { board, a } = await room();
  await lock(a);
  const { issued, refused } = await racedShares(a, a);
  assertOneIssued(board, issued, refused);
});

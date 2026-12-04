'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { addParticipant } = require('../lib/boards');
const { newSecret, hashSecret } = require('../lib/secrets');
const { startServer, makeBoard, openClient, hello, rawClient } = require('./helpers/wsHarness');

const DAY = 24 * 3600 * 1000;

let env;
test.beforeEach(async () => {
  env = await startServer();
});
test.afterEach(() => env.stop());

const countParticipants = () => env.db.prepare('SELECT COUNT(*) AS n FROM participants').get().n;
const teamJoin = (board, name = 'Bob', options) =>
  hello(env.url, { boardId: board.id, teamSecret: board.team, name }, options);

async function expectRefusal(promise, code, closeCode = 1008) {
  const { client, reply } = await promise;
  assert.deepEqual(reply, { type: 'error', code });
  assert.equal(await client.closed, closeCode);
}

test('team-secret join welcomes with a new token and a team of two', async () => {
  const board = makeBoard(env.db, env.clock);
  const { reply } = await teamJoin(board);
  assert.equal(reply.type, 'welcome');
  assert.match(reply.participantToken, /^[A-Za-z0-9_-]{43}$/);
  const { id, name, expiresAt, locked } = reply.board;
  assert.deepEqual(
    { id, name, expiresAt, locked },
    { id: board.id, name: 'Sprint 1', expiresAt: env.clock.t + 14 * DAY, locked: false },
  );
  assert.equal(reply.team.length, 2);
  const me = reply.team.find((p) => p.id === reply.participantId);
  assert.deepEqual(Object.keys(me).sort(), ['colour', 'id', 'isFacilitator', 'name', 'online']);
  assert.equal(me.name, 'Bob');
  assert.equal(me.online, true);
  assert.equal(me.isFacilitator, false);
  const creator = reply.team.find((p) => p.id === board.creatorId);
  assert.equal(creator.online, false);
  assert.equal(creator.isFacilitator, true);
});

test('rejoin with the issued token keeps identity and colour and issues no token', async () => {
  const board = makeBoard(env.db, env.clock);
  const first = await teamJoin(board);
  first.client.close();
  await first.client.closed;
  const { reply } = await hello(env.url, {
    boardId: board.id,
    participantToken: first.reply.participantToken,
  });
  assert.equal(reply.type, 'welcome');
  assert.equal(reply.participantId, first.reply.participantId);
  assert.equal('participantToken' in reply, false);
  const colour = (r) => r.team.find((p) => p.id === r.participantId).colour;
  assert.equal(colour(reply), colour(first.reply));
});

test('facilitator secret in the team-secret field is invalid', async () => {
  const board = makeBoard(env.db, env.clock);
  await expectRefusal(
    hello(env.url, { boardId: board.id, teamSecret: board.facilitator, name: 'Eve' }),
    'invalid',
  );
});

test('unknown board, wrong secret and another board token all give invalid', async () => {
  const board = makeBoard(env.db, env.clock);
  const other = makeBoard(env.db, env.clock, 'Other');
  await expectRefusal(
    hello(env.url, { boardId: board.id, participantToken: other.creatorToken }),
    'invalid',
  );
  await expectRefusal(
    hello(env.url, { boardId: board.id, teamSecret: newSecret(), name: 'X' }),
    'invalid',
  );
  await expectRefusal(
    hello(env.url, { boardId: 'A'.repeat(22), teamSecret: board.team, name: 'X' }),
    'invalid',
  );
});

test('a removed participant token is invalid', async () => {
  const board = makeBoard(env.db, env.clock);
  env.db.prepare('UPDATE participants SET removed = 1 WHERE id = ?').run(board.creatorId);
  await expectRefusal(
    hello(env.url, { boardId: board.id, participantToken: board.creatorToken }),
    'invalid',
  );
});

test('a board past expires_at gives expired and a normal close', async () => {
  const board = makeBoard(env.db, env.clock);
  env.db.prepare('UPDATE boards SET expires_at = ? WHERE id = ?').run(env.clock.t - 1, board.id);
  await expectRefusal(teamJoin(board), 'expired', 1000);
});

test('an empty board older than 24 hours is expired on admission', async () => {
  const board = makeBoard(env.db, env.clock);
  env.clock.t += DAY + 1;
  await expectRefusal(teamJoin(board), 'expired', 1000);
});

test('second tab keeps the participant online; closing both broadcasts offline', async () => {
  const board = makeBoard(env.db, env.clock);
  const watcher = await teamJoin(board, 'Watcher');
  const tab1 = await teamJoin(board, 'Bob');
  const bobId = tab1.reply.participantId;
  const bobOnline = (msg) => msg.team.find((p) => p.id === bobId).online;
  assert.equal(bobOnline(await watcher.client.next()), true);
  assert.equal((await watcher.client.next()).type, 'activity');
  const tab2 = await hello(env.url, {
    boardId: board.id,
    participantToken: tab1.reply.participantToken,
  });
  assert.equal(bobOnline(await watcher.client.next()), true);
  tab1.client.close();
  const afterOne = await watcher.client.next();
  assert.equal(afterOne.type, 'team');
  assert.equal(bobOnline(afterOne), true);
  tab2.client.close();
  assert.equal(bobOnline(await watcher.client.next()), false);
});

test('message before hello, non-JSON, unknown type and extra keys are bad_message', async () => {
  const board = makeBoard(env.db, env.clock);
  const frames = [
    JSON.stringify({ type: 'move', id: 'x' }),
    'not json',
    JSON.stringify({ type: 'hello', boardId: board.id, teamSecret: board.team, name: 'A', x: 1 }),
    JSON.stringify({ type: 'hello', boardId: board.id, teamSecret: board.team }),
    JSON.stringify([1, 2]),
  ];
  for (const frame of frames) {
    const client = openClient(env.url);
    await client.opened;
    client.send(frame);
    assert.deepEqual(await client.next(), { type: 'error', code: 'bad_message' });
    assert.equal(await client.closed, 1008);
  }
  assert.equal((await teamJoin(board)).reply.type, 'welcome');
});

test('a message after welcome that is not a session message is bad_message', async () => {
  const board = makeBoard(env.db, env.clock);
  const { client } = await teamJoin(board);
  client.send({ type: 'hello', boardId: board.id, teamSecret: board.team, name: 'Again' });
  assert.deepEqual(await client.next(), { type: 'error', code: 'bad_message' });
  assert.equal(await client.closed, 1008);
});

test('the 31st concurrently connected participant is refused as full', async () => {
  const board = makeBoard(env.db, env.clock);
  for (let i = 0; i < 30; i += 1) {
    assert.equal((await teamJoin(board, `P${i}`)).reply.type, 'welcome');
  }
  await expectRefusal(teamJoin(board, 'Late'), 'full');
});

test('facilitators are admitted past the online cap; members are not', async () => {
  const board = makeBoard(env.db, env.clock);
  for (let i = 0; i < 30; i += 1) await teamJoin(board, `P${i}`);
  const viaSecret = await hello(env.url, {
    boardId: board.id,
    facilitatorSecret: board.facilitator,
    name: 'Co-host',
  });
  assert.equal(viaSecret.reply.type, 'welcome');
  const viaToken = await hello(env.url, {
    boardId: board.id,
    participantToken: board.creatorToken,
  });
  assert.equal(viaToken.reply.type, 'welcome');
  await expectRefusal(teamJoin(board, 'Late'), 'full');
});

test('the 101st participant ever is refused as full', async () => {
  const board = makeBoard(env.db, env.clock);
  for (let i = 0; i < 99; i += 1) {
    addParticipant(env.db, {
      boardId: board.id,
      tokenHash: hashSecret(newSecret()),
      name: `P${i}`,
      isFacilitator: false,
      now: env.clock.t,
    });
  }
  await expectRefusal(teamJoin(board), 'full');
});

test('a fourth socket for one participant is too_many_sockets', async () => {
  const board = makeBoard(env.db, env.clock);
  const rejoin = { boardId: board.id, participantToken: board.creatorToken };
  for (let i = 0; i < 3; i += 1) assert.equal((await hello(env.url, rejoin)).reply.type, 'welcome');
  await expectRefusal(hello(env.url, rejoin), 'too_many_sockets');
});

test('an invalid token with a valid facilitator secret is invalid and creates nobody', async () => {
  const board = makeBoard(env.db, env.clock);
  const before = countParticipants();
  await expectRefusal(
    hello(env.url, {
      boardId: board.id,
      facilitatorSecret: board.facilitator,
      participantToken: newSecret(),
      name: 'Mallory',
    }),
    'invalid',
  );
  assert.equal(countParticipants(), before);
});

test('the team secret in the facilitator field is invalid and creates nobody', async () => {
  const board = makeBoard(env.db, env.clock);
  const before = countParticipants();
  await expectRefusal(
    hello(env.url, { boardId: board.id, facilitatorSecret: board.team, name: 'Eve' }),
    'invalid',
  );
  assert.equal(countParticipants(), before);
});

test('facilitator secret without a token creates a new facilitator', async () => {
  const board = makeBoard(env.db, env.clock);
  const { reply } = await hello(env.url, {
    boardId: board.id,
    facilitatorSecret: board.facilitator,
    name: 'Co-host',
  });
  assert.match(reply.participantToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(reply.team.find((p) => p.id === reply.participantId).isFacilitator, true);
});

test('promotion via one socket shows isFacilitator to the participant other socket', async () => {
  const board = makeBoard(env.db, env.clock);
  const first = await teamJoin(board);
  const token = first.reply.participantToken;
  const { reply } = await hello(env.url, {
    boardId: board.id,
    facilitatorSecret: board.facilitator,
    participantToken: token,
  });
  assert.equal(reply.participantId, first.reply.participantId);
  assert.equal('participantToken' in reply, false);
  const team = await first.client.next();
  assert.equal(team.type, 'team');
  assert.equal(team.team.find((p) => p.id === reply.participantId).isFacilitator, true);
});

test('a locked board admits tokens and facilitators, and refuses other joins as locked', async () => {
  const board = makeBoard(env.db, env.clock);
  const member = await teamJoin(board);
  env.db.prepare('UPDATE boards SET locked = 1 WHERE id = ?').run(board.id);
  const back = await hello(env.url, {
    boardId: board.id,
    participantToken: member.reply.participantToken,
  });
  assert.equal(back.reply.type, 'welcome');
  assert.equal(back.reply.participantId, member.reply.participantId);
  const fresh = await teamJoin(board, 'Late');
  assert.equal(fresh.reply.type, 'welcome');
  const wrong = { boardId: board.id, teamSecret: board.facilitator, name: 'Q' };
  await expectRefusal(hello(env.url, wrong), 'locked');
  const fac = await hello(env.url, {
    boardId: board.id,
    facilitatorSecret: board.facilitator,
    name: 'F',
  });
  assert.equal(fac.reply.type, 'welcome');
  assert.equal(fac.reply.board.locked, true);
  const creator = { boardId: board.id, participantToken: board.creatorToken };
  assert.equal((await hello(env.url, creator)).reply.type, 'welcome');
});

test('a bad token on a locked board stays invalid', async () => {
  const board = makeBoard(env.db, env.clock);
  env.db.prepare('UPDATE boards SET locked = 1 WHERE id = ?').run(board.id);
  const bad = { boardId: board.id, participantToken: newSecret() };
  await expectRefusal(hello(env.url, bad), 'invalid');
});

test('a swept board sends expired to its open sockets and closes them', async () => {
  const board = makeBoard(env.db, env.clock);
  const { client } = await teamJoin(board);
  env.clock.t += 15 * DAY;
  env.wsServer.sweep();
  assert.deepEqual(await client.next(), { type: 'error', code: 'expired' });
  assert.equal(await client.closed, 1000);
});

test('a message after the board expires closes with expired', async () => {
  const board = makeBoard(env.db, env.clock);
  const { client } = await teamJoin(board);
  env.clock.t += 15 * DAY;
  client.send({ type: 'anything' });
  assert.deepEqual(await client.next(), { type: 'error', code: 'expired' });
  assert.equal(await client.closed, 1000);
});

test('logs carry codes and board ids, never names or secrets', async () => {
  const board = makeBoard(env.db, env.clock);
  const { reply } = await teamJoin(board, 'Zebedee');
  await expectRefusal(
    hello(env.url, { boardId: board.id, teamSecret: board.facilitator, name: 'Q' }),
    'invalid',
  );
  const logs = env.logs();
  for (const s of ['Zebedee', board.team, board.facilitator, reply.participantToken, '127.0.0.1']) {
    assert.equal(logs.includes(s), false);
  }
  assert.ok(logs.includes('invalid'));
});

async function logsAfterThrow(error) {
  await env.stop();
  env = await startServer({
    routes: {
      hold: () => {
        throw error;
      },
    },
  });
  const board = makeBoard(env.db, env.clock);
  const { client } = await teamJoin(board);
  client.send({ type: 'hold', itemId: 'A'.repeat(22) });
  assert.equal(await client.closed, 1011);
  return env
    .logs()
    .split('\n')
    .filter(Boolean)
    .map(JSON.parse)
    .find((l) => l.code === 'internal');
}

test('a throwing route logs frames, never the error message', async () => {
  for (const message of ['SECRET-TEXT', 'line1\nSECRET-TEXT\nline3', 'x\n    at SECRET-TEXT']) {
    const entry = await logsAfterThrow(new Error(message));
    assert.match(entry.stack, /\n\s+at /);
    assert.equal(entry.stack.includes('SECRET-TEXT'), false);
    assert.equal(entry.err, 'Error');
  }
});

test('an error whose stack was overwritten logs no stack', async () => {
  const error = new Error('SECRET-TEXT');
  error.stack = 'SECRET-TEXT somewhere';
  const entry = await logsAfterThrow(error);
  assert.equal('stack' in entry, false);
  assert.equal(JSON.stringify(entry).includes('SECRET-TEXT'), false);
});

test('a server-initiated close of a silent peer ends within the close timeout', async () => {
  await env.stop();
  env = await startServer({
    routes: {
      hold: () => {
        throw new Error('x');
      },
    },
  });
  const board = makeBoard(env.db, env.clock);
  const raw = rawClient(env.url);
  await raw.upgraded;
  raw.sendText(
    JSON.stringify({ type: 'hello', boardId: board.id, teamSecret: board.team, name: 'Q' }),
  );
  await raw.until('welcome');
  raw.sendText(JSON.stringify({ type: 'hold', itemId: 'A'.repeat(22) }));
  await Promise.race([raw.closed, new Promise((resolve) => setTimeout(resolve, 3000))]);
  assert.equal(raw.socket.destroyed, true);
});

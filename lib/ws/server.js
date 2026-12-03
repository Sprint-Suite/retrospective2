'use strict';
const { WebSocketServer } = require('ws');
const { getBoard, isExpired, sweepExpired } = require('../boards');
const { firstMessageSchema } = require('../../schemas/ws');
const { LIMITS, createMessageRate, createUnauthGate } = require('./limits');
const { Presence } = require('./presence');
const { admitHello, welcomeMessage, teamOf, createSession } = require('./hello');
const { createUpgradeHandler } = require('./upgrade');
const { failSocket } = require('./teardown');

function send(ws, message) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

function fail(ws, code) {
  failSocket(ws, code, code === 'expired' ? 1000 : 1008);
}

// The stack without its leading "name: message" line, so only code locations are logged.
function stackFrames(err) {
  const prefix = `${err?.name}: ${err?.message}`;
  if (typeof err?.stack !== 'string' || !err.stack.startsWith(prefix)) return undefined;
  return err.stack.slice(prefix.length);
}

function internalError(ctx, conn, err) {
  ctx.logger.error(
    { code: 'internal', err: err?.name, stack: stackFrames(err) },
    'ws: message failed',
  );
  conn.ws.close(1011);
}

function parseJson(data, isBinary) {
  if (isBinary) return null;
  try {
    return JSON.parse(data.toString('utf8'));
  } catch {
    return null;
  }
}

function broadcastTeam(ctx, boardId, except) {
  const sockets = ctx.presence.boardSockets(boardId).filter((ws) => ws !== except);
  if (sockets.length === 0) return;
  const message = { type: 'team', team: teamOf(ctx, boardId) };
  sockets.forEach((ws) => send(ws, message));
}

function onHello(ctx, conn, msg) {
  clearTimeout(conn.helloTimer);
  const parsed = firstMessageSchema.safeParse(msg);
  if (!parsed.success) return fail(conn.ws, 'bad_message');
  const result = admitHello(ctx, parsed.data);
  if (result.error) {
    ctx.logger.info({ code: result.error, boardId: parsed.data.boardId }, 'ws: hello refused');
    return fail(conn.ws, result.error);
  }
  const { board, participantId } = result;
  conn.session = createSession(ctx.db, board.id, participantId);
  ctx.presence.add(board.id, participantId, conn.ws);
  conn.release();
  send(conn.ws, welcomeMessage(ctx, result));
  return broadcastTeam(ctx, board.id, conn.ws);
}

function onSessionMessage(ctx, conn, msg) {
  const board = getBoard(ctx.db, conn.session.boardId);
  if (!board || isExpired(board, ctx.now())) return fail(conn.ws, 'expired');
  const type = msg?.type;
  if (typeof type !== 'string' || !Object.hasOwn(ctx.routes, type)) {
    return fail(conn.ws, 'bad_message');
  }
  const result = ctx.routes[type](conn.session, msg);
  return Promise.resolve(result).catch((err) => internalError(ctx, conn, err));
}

function onMessage(ctx, conn, data, isBinary) {
  if (conn.ws.readyState !== conn.ws.OPEN) return;
  const verdict = conn.rate.hit();
  if (verdict === 'drop') return;
  if (verdict === 'close') return fail(conn.ws, 'rate_limited');
  const msg = parseJson(data, isBinary);
  try {
    if (conn.session) onSessionMessage(ctx, conn, msg);
    else onHello(ctx, conn, msg);
  } catch (err) {
    internalError(ctx, conn, err);
  }
}

function onClose(ctx, conn) {
  clearTimeout(conn.helloTimer);
  if (!conn.session) return;
  const { boardId, participantId } = conn.session;
  ctx.presence.remove(boardId, participantId, conn.ws);
  if (!ctx.shuttingDown) broadcastTeam(ctx, boardId);
}

function onConnection(ctx, ws, release) {
  const conn = { ws, release, session: null };
  conn.rate = createMessageRate({ perSecond: LIMITS.messagesPerSecond });
  conn.helloTimer = setTimeout(() => failSocket(ws, null, 1008), LIMITS.helloTimeoutMs);
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('error', () => {});
  ws.on('message', (data, isBinary) => onMessage(ctx, conn, data, isBinary));
  ws.on('close', () => onClose(ctx, conn));
}

function sweep(ctx) {
  let ids;
  try {
    ids = sweepExpired(ctx.db, ctx.now());
  } catch (err) {
    ctx.logger.error({ code: 'sweep_failed', err: err.name }, 'ws: sweep failed');
    return;
  }
  ids.forEach((id) => ctx.presence.boardSockets(id).forEach((ws) => fail(ws, 'expired')));
  if (ids.length) ctx.logger.info({ count: ids.length }, 'ws: swept expired boards');
}

function heartbeat(wss) {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}

function attachWs(httpServer, { db, logger, config, now = Date.now, routes = {} }) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: LIMITS.maxPayload,
    closeTimeout: LIMITS.terminateFallbackMs,
  });
  const ctx = { db, logger, now, routes, presence: new Presence() };
  const gate = createUnauthGate();
  const onUpgrade = createUpgradeHandler(
    { wss, gate, publicOrigin: config.publicOrigin, logger },
    (ws, release) => onConnection(ctx, ws, release),
  );
  httpServer.on('upgrade', onUpgrade);
  sweep(ctx);
  const timers = [
    setInterval(() => sweep(ctx), LIMITS.sweepIntervalMs),
    setInterval(() => heartbeat(wss), LIMITS.heartbeatIntervalMs),
  ];
  timers.forEach((t) => t.unref());
  function close() {
    ctx.shuttingDown = true;
    timers.forEach(clearInterval);
    httpServer.off('upgrade', onUpgrade);
    wss.clients.forEach((ws) => ws.close(1001));
    wss.close();
  }
  const steps = { sweep: () => sweep(ctx), heartbeat: () => heartbeat(wss) };
  return { close, ...steps, unauthCount: gate.size };
}

module.exports = { attachWs };

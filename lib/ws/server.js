'use strict';
const { WebSocketServer } = require('ws');
const { getBoard, isExpired, sweepExpired } = require('../boards');
const { firstMessageSchema, sessionMessageSchema } = require('../../schemas/ws');
const { LIMITS, createMessageRate, createUnauthGate } = require('./limits');
const { Presence } = require('./presence');
const { admitHello, welcomeMessage, teamOf, createSession } = require('./hello');
const { createUpgradeHandler } = require('./upgrade');
const { failSocket } = require('./teardown');
const { send, broadcast } = require('./broadcast');
const { Leases, expireLeases, releaseConnLeases } = require('./leases');
const { createRoutes, refuse } = require('./routes');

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
  broadcast(ctx, boardId, { type: 'team', team: teamOf(ctx, boardId) }, { except });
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
  send(conn.ws, welcomeMessage(ctx, result, conn.ws));
  broadcastTeam(ctx, board.id, conn.ws);
  if (result.entry) {
    broadcast(ctx, board.id, { type: 'activity', entry: result.entry }, { except: conn.ws });
  }
}

// A drag over its own limit is dropped silently, whatever the verdict.
function onSessionMessage(ctx, conn, msg) {
  const board = getBoard(ctx.db, conn.session.boardId);
  if (!board || isExpired(board, ctx.now())) return fail(conn.ws, 'expired');
  const parsed = sessionMessageSchema.safeParse(msg);
  if (!parsed.success) return fail(conn.ws, 'bad_message');
  const { type, ref } = parsed.data;
  if (type === 'drag' && conn.dragRate.hit() !== 'ok') return undefined;
  expireLeases(ctx);
  if (!Object.hasOwn(ctx.routes, type)) return refuse(conn, 'unsupported', { ref });
  const result = ctx.routes[type](ctx, conn, parsed.data);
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
  releaseConnLeases(ctx, conn);
  if (!ctx.shuttingDown) broadcastTeam(ctx, boardId);
}

function onConnection(ctx, ws, release) {
  const conn = { ws, release, session: null };
  conn.rate = createMessageRate({ perSecond: LIMITS.messagesPerSecond });
  conn.dragRate = createMessageRate({ perSecond: LIMITS.dragsPerSecond });
  conn.helloTimer = setTimeout(() => failSocket(ws, null, 1008), LIMITS.helloTimeoutMs);
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('error', () => {});
  ws.on('slow_consumer', () =>
    ctx.logger.warn({ code: 'slow_consumer' }, 'ws: slow consumer terminated'),
  );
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

function expireStep(ctx) {
  try {
    expireLeases(ctx);
  } catch (err) {
    ctx.logger.error({ code: 'expire_failed', err: err.name }, 'ws: lease expiry failed');
  }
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

function createContext({ db, logger, now, routes }) {
  return {
    db,
    logger,
    now,
    routes,
    presence: new Presence(),
    holds: new Leases(LIMITS.holdLeaseMs),
    edits: new Leases(LIMITS.editLeaseMs),
  };
}

function startTimers({ sweep: sweepStep, heartbeat: beat, expireLeases: expire }) {
  const timers = [
    setInterval(sweepStep, LIMITS.sweepIntervalMs),
    setInterval(beat, LIMITS.heartbeatIntervalMs),
    setInterval(expire, LIMITS.leaseExpiryIntervalMs),
  ];
  timers.forEach((t) => t.unref());
  return timers;
}

function attachWs(httpServer, { db, logger, config, now = Date.now, routes = createRoutes() }) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: LIMITS.maxPayload,
    closeTimeout: LIMITS.terminateFallbackMs,
  });
  const ctx = createContext({ db, logger, now, routes });
  const gate = createUnauthGate();
  const onUpgrade = createUpgradeHandler(
    { wss, gate, publicOrigin: config.publicOrigin, logger },
    (ws, release) => onConnection(ctx, ws, release),
  );
  httpServer.on('upgrade', onUpgrade);
  sweep(ctx);
  const steps = {
    sweep: () => sweep(ctx),
    heartbeat: () => heartbeat(wss),
    expireLeases: () => expireStep(ctx),
  };
  const timers = startTimers(steps);
  function close() {
    ctx.shuttingDown = true;
    timers.forEach(clearInterval);
    httpServer.off('upgrade', onUpgrade);
    wss.clients.forEach((ws) => ws.close(1001));
    wss.close();
  }
  return { close, ...steps, unauthCount: gate.size };
}

module.exports = { attachWs };

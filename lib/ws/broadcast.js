'use strict';
const { LIMITS } = require('./limits');

// A socket that is not draining its output is dropped rather than buffered for.
// terminate() leaves it CLOSING, so 'slow_consumer' is emitted once per socket.
function send(ws, message) {
  if (ws.readyState !== ws.OPEN) return;
  if (ws.bufferedAmount > LIMITS.maxBufferedBytes) {
    ws.terminate();
    ws.emit('slow_consumer');
    return;
  }
  ws.send(JSON.stringify(message));
}

// The origin socket gets the event with its own ref; nobody else ever sees a ref.
function broadcast(ctx, boardId, message, { except, ref, origin } = {}) {
  const echoed = ref === undefined ? message : { ...message, ref };
  for (const ws of ctx.presence.boardSockets(boardId)) {
    if (ws !== except) send(ws, ws === origin ? echoed : message);
  }
}

const REFUSAL_FIELDS = ['ref', 'itemId', 'current', 'count', 'linkGen'];

// A non-fatal refusal, sent to the requesting socket only.
function refuse(conn, code, options = {}) {
  const message = { type: 'refused', code };
  for (const field of REFUSAL_FIELDS) {
    if (options[field] !== undefined) message[field] = options[field];
  }
  send(conn.ws, message);
}

module.exports = { send, broadcast, refuse };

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

// A non-fatal refusal, sent to the requesting socket only.
function refuse(conn, code, { ref, itemId, current, count } = {}) {
  const message = { type: 'refused', code };
  if (ref !== undefined) message.ref = ref;
  if (itemId !== undefined) message.itemId = itemId;
  if (current !== undefined) message.current = current;
  if (count !== undefined) message.count = count;
  send(conn.ws, message);
}

module.exports = { send, broadcast, refuse };

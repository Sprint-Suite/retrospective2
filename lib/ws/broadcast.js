'use strict';

function send(ws, message) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

// The origin socket gets the event with its own ref; nobody else ever sees a ref.
function broadcast(ctx, boardId, message, { except, ref, origin } = {}) {
  const echoed = ref === undefined ? message : { ...message, ref };
  for (const ws of ctx.presence.boardSockets(boardId)) {
    if (ws !== except) send(ws, ws === origin ? echoed : message);
  }
}

module.exports = { send, broadcast };

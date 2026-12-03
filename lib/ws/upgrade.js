'use strict';
const { STATUS_CODES } = require('node:http');
const { clientAddress, rateLimitKey } = require('../clientAddress');
const { LIMITS, createUnauthGate } = require('./limits');

function refuse(socket, status) {
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
}

// Path, exact Origin and the unauthenticated-socket caps are all checked
// before the ws handshake. onAccept receives the socket and its slot release.
function createUpgradeHandler({ wss, publicOrigin, logger }, onAccept) {
  const gate = createUnauthGate({
    perAddress: LIMITS.unauthPerAddress,
    global: LIMITS.unauthGlobal,
  });
  return (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    if (req.url !== '/ws') return refuse(socket, 404);
    if (req.headers.origin !== publicOrigin) {
      logger.info({ status: 403 }, 'ws: upgrade refused');
      return refuse(socket, 403);
    }
    const release = gate.admit(rateLimitKey(clientAddress(req)));
    if (!release) {
      logger.warn({ status: 429 }, 'ws: upgrade refused');
      return refuse(socket, 429);
    }
    socket.once('close', release);
    return wss.handleUpgrade(req, socket, head, (ws) => onAccept(ws, release));
  };
}

module.exports = { createUpgradeHandler };

'use strict';
const { LIMITS } = require('./limits');

// Sends the error frame (when there is one) and the close frame, then destroys
// the transport once the error frame has flushed. A peer that never answers the
// close frame therefore cannot keep the socket, or its unauthenticated slot,
// open for longer than the fallback.
function failSocket(ws, code, closeCode) {
  if (ws.readyState !== ws.OPEN) return;
  const fallback = setTimeout(() => ws.terminate(), LIMITS.terminateFallbackMs).unref();
  if (code) {
    ws.send(JSON.stringify({ type: 'error', code }), () => {
      clearTimeout(fallback);
      ws.terminate();
    });
  }
  ws.close(closeCode);
}

const NORMAL_CLOSE = new Set(['expired', 'deleted']);

// The board is gone for an expected reason: close 1000. Everything else is a policy close.
function fail(ws, code) {
  failSocket(ws, code, NORMAL_CLOSE.has(code) ? 1000 : 1008);
}

module.exports = { failSocket, fail };

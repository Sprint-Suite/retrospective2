'use strict';
const net = require('node:net');

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// The socket peer is the address, except behind the local reverse proxy, whose
// X-Real-IP is trusted. X-Forwarded-For is never read.
function clientAddress(req) {
  const peer = req.socket.remoteAddress;
  if (!LOOPBACK.has(peer)) return peer;
  const real = req.headers['x-real-ip'];
  return typeof real === 'string' && net.isIP(real) !== 0 ? real : peer;
}

module.exports = { clientAddress };

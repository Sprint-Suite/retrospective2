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

function expandV6(address) {
  const [head, tail] = address.split('%')[0].split('::');
  const groups = (part) => (part ? part.split(':') : []);
  const front = groups(head);
  const back = groups(tail);
  const last = back[back.length - 1] ?? front[front.length - 1];
  if (last?.includes('.')) {
    const o = last.split('.').map(Number);
    const hex = [(o[0] << 8) | o[1], (o[2] << 8) | o[3]].map((n) => n.toString(16));
    (back.length ? back : front).splice(-1, 1, ...hex);
  }
  const fill = tail === undefined ? [] : Array(8 - front.length - back.length).fill('0');
  return [...front, ...fill, ...back].map((g) => parseInt(g, 16));
}

// Limiter key: IPv4 and IPv4-mapped IPv6 by full address, other IPv6 by /64 prefix.
function rateLimitKey(address) {
  if (net.isIPv6(address) === false) return address;
  const g = expandV6(address);
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) {
    return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  }
  return (
    g
      .slice(0, 4)
      .map((n) => n.toString(16))
      .join(':') + '::/64'
  );
}

module.exports = { clientAddress, rateLimitKey };

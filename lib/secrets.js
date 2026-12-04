'use strict';

const nodeCrypto = require('node:crypto');

function newSecret() {
  return nodeCrypto.randomBytes(32).toString('base64url');
}

function hashSecret(secret) {
  return nodeCrypto.createHash('sha256').update(secret).digest('hex');
}

function safeEqual(a, b) {
  return a.length === b.length && nodeCrypto.timingSafeEqual(a, b);
}

function matchesHash(secret, hash) {
  if (typeof secret !== 'string' || typeof hash !== 'string') return false;
  return safeEqual(Buffer.from(hashSecret(secret)), Buffer.from(hash));
}

module.exports = { newSecret, hashSecret, matchesHash };

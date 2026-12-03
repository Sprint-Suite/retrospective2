'use strict';

const nodeCrypto = require('node:crypto');

const REQUIRED_CLAIMS = ['boardId', 'participantId', 'purpose', 'exp'];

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

function mac(key, payload) {
  return nodeCrypto.createHmac('sha256', key).update(payload).digest();
}

function signToken(key, claims) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${mac(key, payload).toString('base64url')}`;
}

function parseClaims(payload) {
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return claims !== null && typeof claims === 'object' ? claims : null;
  } catch {
    return null;
  }
}

function hasRequiredClaims(claims) {
  return REQUIRED_CLAIMS.every((name) => claims[name] !== undefined && claims[name] !== null);
}

// The mac is compared as its canonical base64url string, so padded or
// otherwise re-spelled encodings of the right bytes are rejected.
function verifyToken(key, token, { purpose, now } = {}) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, supplied] = parts;
  const expected = mac(key, payload).toString('base64url');
  if (!safeEqual(Buffer.from(supplied), Buffer.from(expected))) return null;
  const claims = parseClaims(payload);
  if (!claims || !hasRequiredClaims(claims)) return null;
  if (claims.purpose !== purpose) return null;
  if (typeof claims.exp !== 'number' || !(now < claims.exp)) return null;
  return claims;
}

module.exports = { newSecret, hashSecret, matchesHash, signToken, verifyToken };

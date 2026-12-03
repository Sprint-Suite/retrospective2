'use strict';
const path = require('node:path');
const { readTurnstileConfig } = require('./turnstile');

const TOKEN_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'whiteboard.db');

// The app and scripts/db-maintenance.js must open the same file.
function resolveDbPath(env) {
  return env.WHITEBOARD_DB_PATH || DEFAULT_DB_PATH;
}

function required(env, name) {
  if (!env[name]) throw new Error(`${name} is required`);
  return env[name];
}

function readTokenKey(env) {
  const hex = required(env, 'RETRO_TOKEN_KEY');
  if (!TOKEN_KEY_PATTERN.test(hex)) {
    throw new Error('RETRO_TOKEN_KEY must be exactly 64 hex characters');
  }
  return Buffer.from(hex, 'hex');
}

function positiveInt(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

// The WebSocket origin that matches an http(s) public origin.
function wsOrigin(publicOrigin) {
  return publicOrigin.replace(/^http/, 'ws');
}

// Every value is required in every environment; tests inject config objects instead.
function readConfig(env) {
  return {
    port: positiveInt(env, 'PORT', 3001),
    dbPath: resolveDbPath(env),
    publicOrigin: required(env, 'PUBLIC_ORIGIN'),
    tokenKey: readTokenKey(env),
    createLimitPerHour: positiveInt(env, 'CREATE_LIMIT_PER_HOUR', 10),
    turnstile: readTurnstileConfig(env),
  };
}

module.exports = { readConfig, resolveDbPath, wsOrigin };

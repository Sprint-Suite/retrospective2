'use strict';
const path = require('node:path');
const express = require('express');
const { makeRequestLogger } = require('../middleware/requestLogger');
const { makeErrorHandler } = require('../middleware/errorHandler');
const { makeSecurityHeaders, DEFAULT_CSP } = require('../middleware/securityHeaders');

const { mountBoardRoutes } = require('./boardRoutes');

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
const CSP =
  DEFAULT_CSP.replace("connect-src 'self'", "connect-src 'self' wss: ws:").replace(
    "script-src 'self'",
    `script-src 'self' ${TURNSTILE_ORIGIN}`,
  ) + `; frame-src ${TURNSTILE_ORIGIN}`;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function noStore(_req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

function createApp({ logger, db, config, verifyTurnstile, rateLimiter }) {
  const app = express();
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.use(makeSecurityHeaders({ contentSecurityPolicy: CSP }));
  app.use(makeRequestLogger(logger));
  app.use('/api', noStore);
  app.use(express.json({ limit: '4kb' }));
  if (db) mountBoardRoutes(app, { db, config, verifyTurnstile, rateLimiter });
  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use(express.static(PUBLIC_DIR, { index: false, extensions: [] }));
  app.use((_req, res) => res.status(404).type('text/plain').send('Not found'));
  app.use(makeErrorHandler({ logger, nodeEnv: process.env.NODE_ENV }));
  return app;
}

module.exports = { createApp };

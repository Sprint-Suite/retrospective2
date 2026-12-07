'use strict';
const path = require('node:path');
const express = require('express');
const { makeRequestLogger } = require('../middleware/requestLogger');
const { makeErrorHandler } = require('../middleware/errorHandler');
const { makeSecurityHeaders, DEFAULT_CSP } = require('../middleware/securityHeaders');

const { mountBoardRoutes } = require('./boardRoutes');
const { wsOrigin } = require('./config');

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

function buildCsp(publicOrigin) {
  const connect = publicOrigin ? `'self' ${wsOrigin(publicOrigin)}` : "'self'";
  return (
    DEFAULT_CSP.replace("connect-src 'self'", `connect-src ${connect}`).replace(
      "script-src 'self'",
      `script-src 'self' ${TURNSTILE_ORIGIN}`,
    ) + `; frame-src ${TURNSTILE_ORIGIN}`
  );
}
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function noStore(_req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

const BODY_ERRORS = {
  'entity.parse.failed': [400, 'invalid_request'],
  'entity.too.large': [413, 'too_large'],
};

// Body-parser errors carry the raw body, so they are answered here and never logged.
function bodyParseError(err, _req, res, next) {
  const mapped = BODY_ERRORS[err.type];
  if (!mapped) return next(err);
  return res.status(mapped[0]).json({ error: mapped[1] });
}

// Other addresses that would serve a public page; each answers with a 301 to the canonical path.
// Matched on the decoded, normalised path, the same form express.static reads from disk.
const PAGE_ALIASES = { '/index.html': '/', '/privacy.html': '/privacy', '/privacy/': '/privacy' };
const HIDDEN_FILES = new Set(['/board.html']);

function filePath(req) {
  try {
    return path.posix.normalize(decodeURIComponent(req.path));
  } catch {
    return req.path;
  }
}

function guardPageFiles(req, res, next) {
  const file = filePath(req);
  if (HIDDEN_FILES.has(file)) return notFound(req, res);
  const to = PAGE_ALIASES[file];
  if (!to) return next();
  const query = req.url.indexOf('?');
  return res.redirect(301, query === -1 ? to : to + req.url.slice(query));
}

function notFound(_req, res) {
  res.status(404).type('text/plain').send('Not found');
}

function createApp({ logger, db, config, verifyTurnstile, rateLimiter }) {
  const app = express();
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.set('case sensitive routing', true);
  app.use(makeSecurityHeaders({ contentSecurityPolicy: buildCsp(config?.publicOrigin) }));
  app.use(makeRequestLogger(logger));
  app.use('/api', noStore);
  app.use(express.json({ limit: '4kb' }));
  app.use(bodyParseError);
  if (db) mountBoardRoutes(app, { db, config, verifyTurnstile, rateLimiter });
  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use(guardPageFiles);
  app.get('/', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
  app.get('/privacy', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'privacy.html')));
  app.get(/^\/b\/[A-Za-z0-9_-]{22}$/, (_req, res) =>
    res.sendFile(path.join(PUBLIC_DIR, 'board.html')),
  );
  app.use(express.static(PUBLIC_DIR, { index: false, extensions: [] }));
  app.use(notFound);
  app.use(makeErrorHandler({ logger, nodeEnv: process.env.NODE_ENV }));
  return app;
}

module.exports = { createApp };

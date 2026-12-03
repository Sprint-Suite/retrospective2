'use strict';
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const http = require('node:http');

// The env file lives outside the repo so repo-wide readers never see it; the in-repo path is the production fallback.
const homeEnvFile = path.join(os.homedir(), '.config', 'retrospective', '.env');
const envFile =
  process.env.RETRO_ENV_FILE ||
  (fs.existsSync(homeEnvFile) ? homeEnvFile : path.join(__dirname, '.env'));
require('dotenv').config({ path: envFile, quiet: true });

const { logger } = require('./lib/logger');
const { createApp } = require('./lib/app');
const { readConfig } = require('./lib/config');
const { openDb } = require('./lib/db');
const { createRateLimiter } = require('./lib/rateLimit');
const { createTurnstileVerifier } = require('./lib/turnstile');
const { attachWs } = require('./lib/ws/server');

const HOUR_MS = 3600 * 1000;
const PRUNE_INTERVAL_MS = 60 * 1000;

const config = readConfig(process.env);
const db = openDb(config.dbPath);
const rateLimiter = createRateLimiter({ limit: config.createLimitPerHour, windowMs: HOUR_MS });
setInterval(() => rateLimiter.prune(), PRUNE_INTERVAL_MS).unref();
const verifyTurnstile = createTurnstileVerifier({
  secret: config.turnstile.secret,
  expectedHostname: config.turnstile.expectedHostname,
});

const app = createApp({ logger, db, config, verifyTurnstile, rateLimiter });
const server = http.createServer(app);
attachWs(server, { db, logger, config });
server.listen(config.port, '127.0.0.1', () =>
  logger.info({ port: config.port }, 'retrospective listening'),
);

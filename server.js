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

const port = Number.parseInt(process.env.PORT || '3001', 10);
const server = http.createServer(createApp({ logger }));
server.listen(port, () => logger.info({ port }, 'retrospective listening'));

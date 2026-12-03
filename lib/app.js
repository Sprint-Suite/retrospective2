"use strict";
const path = require("node:path");
const express = require("express");
const { makeRequestLogger } = require("../middleware/requestLogger");
const { makeErrorHandler } = require("../middleware/errorHandler");
const { makeSecurityHeaders, DEFAULT_CSP } = require("../middleware/securityHeaders");

const CSP = DEFAULT_CSP.replace("connect-src 'self'", "connect-src 'self' wss: ws:");
const PUBLIC_DIR = path.join(__dirname, "..", "public");

function createApp({ logger }) {
  const app = express();
  app.disable("x-powered-by");
  app.use(makeSecurityHeaders({ contentSecurityPolicy: CSP }));
  app.use(makeRequestLogger(logger));
  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use(express.static(PUBLIC_DIR, { index: false, extensions: [] }));
  app.use((_req, res) => res.status(404).type("text/plain").send("Not found"));
  app.use(makeErrorHandler({ logger, nodeEnv: process.env.NODE_ENV }));
  return app;
}

module.exports = { createApp };

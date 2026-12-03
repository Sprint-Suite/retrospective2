// middleware/requestLogger.js — per-request structured logging via pino-http. CommonJS.
const { pinoHttp } = require('pino-http');
const { randomUUID } = require('node:crypto');

const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

// Route pattern when a route matched, else the path alone: query strings can carry secrets.
function loggedPath(req) {
  if (req.route && typeof req.route.path === 'string') return req.route.path;
  const url = String(req.originalUrl || req.url || '');
  const q = url.indexOf('?');
  return q === -1 ? url : url.slice(0, q);
}

// Only id, method and path: never headers or bodies, so cookies/authorization can't leak.
function withRoute(req, _res, val) {
  return { ...val, req: { id: req.id, method: req.method, url: loggedPath(req) } };
}

function makeRequestLogger(logger) {
  return pinoHttp({
    logger,
    // The completion record carries req, built after routing so the route pattern is known.
    quietReqLogger: true,
    quietResLogger: true,
    customSuccessObject: withRoute,
    customErrorObject: (req, res, _err, val) => withRoute(req, res, val),
    genReqId(req, res) {
      const incoming = req.headers['x-request-id'];
      const id =
        typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    customLogLevel(req, res, err) {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    serializers: {
      // Log only the status — never response headers — so Set-Cookie (session id) can't leak.
      res(res) {
        return { statusCode: res.statusCode };
      },
    },
  });
}

module.exports = { makeRequestLogger };

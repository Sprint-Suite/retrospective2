'use strict';
const { createBoard, addParticipant, bumpCounter } = require('./boards');
const { newSecret, hashSecret } = require('./secrets');
const { clientAddress, rateLimitKey } = require('./clientAddress');
const { validate } = require('./validate');
const { createBoardSchema } = require('../schemas/boards');

const VERDICT_STATUS = { rejected: [403, 'turnstile_rejected'] };
const UNAVAILABLE = [503, 'turnstile_unavailable'];

function insertBoard(db, { boardName, yourName }) {
  const secrets = { team: newSecret(), facilitator: newSecret(), participant: newSecret() };
  const now = Date.now();
  const boardId = db.transaction(() => {
    const { id } = createBoard(db, {
      name: boardName,
      teamHash: hashSecret(secrets.team),
      facilitatorHash: hashSecret(secrets.facilitator),
      now,
    });
    addParticipant(db, {
      boardId: id,
      tokenHash: hashSecret(secrets.participant),
      name: yourName,
      isFacilitator: true,
      now,
    });
    bumpCounter(db, 'boards_created', new Date(now).toISOString().slice(0, 10));
    return id;
  })();
  return {
    boardId,
    teamSecret: secrets.team,
    facilitatorSecret: secrets.facilitator,
    participantToken: secrets.participant,
  };
}

function limitCreation(rateLimiter) {
  return (req, res, next) => {
    if (rateLimiter.hit(rateLimitKey(clientAddress(req)))) return next();
    return res.status(429).json({ error: 'rate_limited' });
  };
}

function createBoardHandler({ db, verifyTurnstile }) {
  return async (req, res, next) => {
    try {
      const verdict = await verifyTurnstile(req.body.turnstileToken, clientAddress(req));
      if (!verdict.ok) {
        const [status, error] = VERDICT_STATUS[verdict.reason] ?? UNAVAILABLE;
        return res.status(status).json({ error });
      }
      return res.status(201).json(insertBoard(db, req.body));
    } catch (err) {
      return next(err);
    }
  };
}

function invalidRequest(_req, res) {
  res.status(400).json({ error: 'invalid_request' });
}

function mountBoardRoutes(app, { db, config, verifyTurnstile, rateLimiter }) {
  app.get('/api/config', (_req, res) => res.json({ turnstileSiteKey: config.turnstile.siteKey }));
  app.post(
    '/api/boards',
    validate(createBoardSchema, { onInvalid: invalidRequest }),
    limitCreation(rateLimiter),
    createBoardHandler({ db, verifyTurnstile }),
  );
}

module.exports = { mountBoardRoutes };

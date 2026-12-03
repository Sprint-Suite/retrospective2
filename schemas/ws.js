'use strict';
const { z } = require('zod');

const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

// Which credential set a hello carries; null when the combination is not allowed.
function helloKind(m) {
  if (m.teamSecret !== undefined) {
    const ok = m.name !== undefined && m.facilitatorSecret === undefined;
    return ok && m.participantToken === undefined ? 'member' : null;
  }
  if (m.facilitatorSecret !== undefined) {
    return m.name !== undefined || m.participantToken !== undefined ? 'facilitator' : null;
  }
  return m.participantToken !== undefined && m.name === undefined ? 'rejoin' : null;
}

const helloSchema = z
  .object({
    type: z.literal('hello'),
    boardId: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
    participantToken: secret.optional(),
    teamSecret: secret.optional(),
    facilitatorSecret: secret.optional(),
    name: z.string().trim().min(1).max(30).optional(),
  })
  .strict()
  .refine((m) => helloKind(m) !== null);

const firstMessageSchema = z.discriminatedUnion('type', [helloSchema]);

module.exports = { firstMessageSchema, helloKind };

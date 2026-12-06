'use strict';
const { z } = require('zod');
const { GEOMETRY } = require('../lib/geometry');

const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const id22 = z.string().regex(/^[A-Za-z0-9_-]{22}$/);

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
    boardId: id22,
    participantToken: secret.optional(),
    teamSecret: secret.optional(),
    facilitatorSecret: secret.optional(),
    name: z.string().trim().min(1).max(30).optional(),
  })
  .strict()
  .refine((m) => helloKind(m) !== null);

const firstMessageSchema = z.discriminatedUnion('type', [helloSchema]);

const { min, max, boardWidth, maxHeight } = GEOMETRY;
const geometry = {
  x: z.number(),
  y: z.number(),
  w: z.number().min(min.w).max(max.w),
  h: z.number().min(min.h).max(max.h),
};
const onBoard = (m) => m.x >= 0 && m.y >= 0 && m.x <= boardWidth - m.w && m.y <= maxHeight - m.h;
const ref = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,16}$/)
  .optional();

const message = (type, shape) => z.object({ type: z.literal(type), ref, ...shape }).strict();
const placed = (type, shape) => message(type, { ...shape, ...geometry }).refine(onBoard);
const onItem = (type) => message(type, { itemId: id22 });

const timerMessage = message('timer', {
  action: z.enum(['start', 'pause', 'reset', 'add_minute', 'set']),
  durationMs: z.number().int().min(10_000).max(3_600_000).multipleOf(1000).optional(),
}).refine((m) => (m.action === 'set') === (m.durationMs !== undefined));

const sessionMessageSchema = z.discriminatedUnion('type', [
  placed('create', {
    kind: z.enum(['note', 'action']),
    text: z.string().min(1).max(500).optional(),
  }),
  placed('drag', { itemId: id22 }),
  placed('release', { itemId: id22 }),
  message('edit_save', {
    itemId: id22,
    version: z.number().int().min(0),
    text: z.string().max(500),
  }),
  message('create_action', { noteId: id22 }),
  message('link', { itemId: id22, noteId: id22 }),
  message('unlink', { itemId: id22, noteId: id22 }),
  message('set_owner', { itemId: id22, owner: z.string().trim().max(60) }),
  message('tidy', {}),
  message('untidy', {}),
  timerMessage,
  message('remove_participant', { participantId: id22 }),
  message('lock', {}),
  message('share', { teamGen: z.number().int().min(1) }),
  message('regenerate_facilitator', {}),
  message('export', { format: z.enum(['csv', 'activity_csv', 'json']) }),
  message('delete_board', { confirmName: z.string().min(1).max(60) }),
  message('check_links', { teamSecret: secret.optional(), facilitatorSecret: secret.optional() }),
  ...['hold', 'edit_start', 'edit_renew', 'edit_end', 'delete', 'restore'].map(onItem),
]);

module.exports = { firstMessageSchema, sessionMessageSchema, helloKind };

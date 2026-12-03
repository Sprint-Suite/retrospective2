'use strict';
const { z } = require('zod');

const createBoardSchema = z
  .object({
    boardName: z.string().trim().min(1).max(60),
    yourName: z.string().trim().min(1).max(30),
    turnstileToken: z.string().min(1).max(2048),
  })
  .strict();

module.exports = { createBoardSchema };

'use strict';
const boards = require('../boards');
const { broadcast } = require('./broadcast');

function timerOf(board) {
  let state = 'idle';
  if (board.timer_ends_at !== null) state = 'running';
  else if (board.timer_remaining_ms !== null) state = 'paused';
  return {
    state,
    durationMs: board.timer_duration_ms,
    endsAt: board.timer_ends_at,
    remainingMs: board.timer_remaining_ms,
  };
}

// Never carries a secret: only generations of the links.
function boardWire(board, now) {
  return {
    id: board.id,
    name: board.name,
    expiresAt: board.expires_at,
    locked: board.locked === 1,
    tidyUndo: board.tidy_undo !== null,
    linkGen: { team: board.team_gen, facilitator: board.facilitator_gen },
    timer: timerOf(board),
    serverNow: now,
  };
}

function broadcastBoard(ctx, boardId, options = {}) {
  const board = boards.getBoard(ctx.db, boardId);
  broadcast(ctx, boardId, { type: 'board', board: boardWire(board, ctx.now()) }, options);
}

module.exports = { boardWire, broadcastBoard };

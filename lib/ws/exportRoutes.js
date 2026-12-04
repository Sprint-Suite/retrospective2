'use strict';
const boards = require('../boards');
const limits = require('./limits');
const { buildExport } = require('../exportData');
const { itemsCsv, activityCsv, exportFilename } = require('../csv');
const { refuse } = require('./broadcast');
const { releaseBoardLeases } = require('./leases');
const { fail } = require('./teardown');
const { requireFacilitator } = require('./routeKit');

const SOCKET_GAP_MS = 3000;
const BOARD_GAP_MS = 1000;
const CSV = 'text/csv;charset=utf-8';
const FORMATS = {
  csv: { mime: CSV, body: itemsCsv },
  activity_csv: { mime: CSV, body: activityCsv },
  json: { mime: 'application/json', body: (exp) => JSON.stringify(exp) },
};

function tooSoon(ctx, conn, now) {
  const boardAt = ctx.lastBoardExport.get(conn.session.boardId) ?? -Infinity;
  return now - (conn.lastExportAt ?? -Infinity) < SOCKET_GAP_MS || now - boardAt < BOARD_GAP_MS;
}

// Stamped on every build, served or not, so a refused export still costs its throttle.
// Entries older than the board gap no longer throttle anything, so the map stays small.
function stampBuild(ctx, conn, now) {
  conn.lastExportAt = now;
  for (const [boardId, at] of ctx.lastBoardExport) {
    if (now - at >= BOARD_GAP_MS) ctx.lastBoardExport.delete(boardId);
  }
  ctx.lastBoardExport.set(conn.session.boardId, now);
}

function exportFrame(ctx, boardId, msg, now) {
  const exp = buildExport(ctx.db, boardId, now);
  const { mime, body } = FORMATS[msg.format];
  const reply = {
    type: 'export',
    ...(msg.ref === undefined ? {} : { ref: msg.ref }),
    format: msg.format,
    filename: exportFilename(exp.board.name, now, msg.format),
    mime,
    body: body(exp),
  };
  return JSON.stringify(reply);
}

// A socket that could not take even the largest reply is refused before any build.
// The reply is serialised once and measured before sending; one that would push the
// socket over its buffer ceiling is refused rather than queued.
function onExport(ctx, conn, msg) {
  if (!requireFacilitator(conn, msg)) return undefined;
  const now = ctx.now();
  const { ref } = msg;
  if (tooSoon(ctx, conn, now)) return refuse(conn, 'too_soon', { ref });
  const ceiling = limits.LIMITS.maxBufferedBytes;
  if (conn.ws.bufferedAmount > ceiling - limits.EXPORT_MAX_BYTES) {
    return refuse(conn, 'busy', { ref });
  }
  stampBuild(ctx, conn, now);
  const frame = exportFrame(ctx, conn.session.boardId, msg, now);
  const bytes = Buffer.byteLength(frame);
  if (bytes > limits.EXPORT_MAX_BYTES) return refuse(conn, 'too_large', { ref });
  if (conn.ws.bufferedAmount + bytes > ceiling) return refuse(conn, 'busy', { ref });
  conn.ws.send(frame);
  return boards.bumpCounter(ctx.db, 'exports', boards.utcDay(now));
}

// Not a mutate(): there is no revision left to bump. Leases end before any socket closes.
function onDeleteBoard(ctx, conn, msg) {
  if (!requireFacilitator(conn, msg)) return;
  const { boardId } = conn.session;
  if (msg.confirmName.trim() !== boards.getBoard(ctx.db, boardId).name) {
    refuse(conn, 'name_mismatch', { ref: msg.ref });
    return;
  }
  boards.deleteBoard(ctx.db, boardId);
  releaseBoardLeases(ctx, boardId);
  ctx.presence.boardSockets(boardId).forEach((ws) => fail(ws, 'deleted'));
  ctx.logger.info({ code: 'board_deleted' }, 'ws: board deleted');
}

module.exports = { exportRoutes: { export: onExport, delete_board: onDeleteBoard } };

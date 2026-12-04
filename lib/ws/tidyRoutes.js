'use strict';
const items = require('../items');
const boards = require('../boards');
const { tidyLayout } = require('../tidy');
const { refuse } = require('./broadcast');
const { broadcastBoard } = require('./boardEvents');
const { Refusal, log, activity, publish, commit } = require('./routeKit');

const refuseTo = (conn, code, msg, extra) => refuse(conn, code, { ref: msg.ref, ...extra });

function setTidyUndo(db, boardId, snapshot) {
  const value = snapshot === null ? null : JSON.stringify(snapshot);
  db.prepare('UPDATE boards SET tidy_undo = ? WHERE id = ?').run(value, boardId);
}

function applyTidy(ctx, conn) {
  const { boardId } = conn.session;
  const live = items.listLiveItems(ctx.db, boardId);
  const changes = tidyLayout(live);
  if (changes.length === 0) throw new Refusal('nothing');
  const before = new Map(live.map((item) => [item.id, item]));
  const snapshot = changes.map(({ id }) => {
    const { x, y, w, h } = before.get(id);
    return { id, x, y, w, h };
  });
  changes.forEach((change) => items.setGeometry(ctx.db, before.get(change.id), change));
  setTidyUndo(ctx.db, boardId, snapshot);
  return { moved: changes.map(({ id }) => id), entries: [log(ctx, conn, { kind: 'tidied' })] };
}

function applyUntidy(ctx, conn) {
  const { boardId } = conn.session;
  const raw = boards.getBoard(ctx.db, boardId).tidy_undo;
  if (raw === null) throw new Refusal('no_undo');
  const snapshot = JSON.parse(raw);
  snapshot.forEach((geometry) => {
    const item = items.getItem(ctx.db, boardId, geometry.id);
    if (item !== null) items.setGeometry(ctx.db, item, geometry);
  });
  setTidyUndo(ctx.db, boardId, null);
  return { moved: snapshot.map(({ id }) => id), entries: [log(ctx, conn, { kind: 'untidied' })] };
}

// Tidy only runs while nothing on the board is held.
function holdCount(ctx, conn) {
  return ctx.holds.snapshot(conn.session.boardId).length;
}

function facilitatorRun(apply, { guard = () => 0 } = {}) {
  return (ctx, conn, msg) => {
    if (!conn.session.isFacilitator) return refuseTo(conn, 'forbidden', msg);
    const count = guard(ctx, conn);
    if (count > 0) return refuseTo(conn, 'busy', msg, { count });
    const { boardId } = conn.session;
    const done = commit(ctx, conn, msg, () => apply(ctx, conn));
    if (!done) return undefined;
    const rows = done.result.moved.map((id) => items.getItem(ctx.db, boardId, id));
    const event = {
      type: 'items_moved',
      items: items.wireItems(ctx.db, boardId, rows),
      rev: done.rev,
    };
    publish(ctx, conn, msg.ref, [event]);
    broadcastBoard(ctx, boardId);
    return publish(ctx, conn, undefined, activity(done.result.entries));
  };
}

const tidyRoutes = {
  tidy: facilitatorRun(applyTidy, { guard: holdCount }),
  untidy: facilitatorRun(applyUntidy),
};

module.exports = { tidyRoutes };

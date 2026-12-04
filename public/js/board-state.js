// Board state from the welcome snapshot plus server events. Pure: no DOM, no sockets.
// Values mirror lib/geometry.js and the server's activity cap.

export const BOARD = {
  width: 1600,
  maxHeight: 24000,
  columnWidth: 400,
  columns: ['keep', 'stop', 'start', 'actions'],
  standard: { w: 180, h: 130 },
  min: { w: 90, h: 65 },
  max: { w: 540, h: 390 },
};
const MAX_ACTIVITY = 2000;

const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);

// Geometry the server schema accepts; anything outside it closes the socket.
export function clampGeometry({ x, y, w, h }) {
  const cw = clamp(Math.round(w), BOARD.min.w, BOARD.max.w);
  const ch = clamp(Math.round(h), BOARD.min.h, BOARD.max.h);
  return {
    x: clamp(Math.round(x), 0, BOARD.width - cw),
    y: clamp(Math.round(y), 0, BOARD.maxHeight - ch),
    w: cw,
    h: ch,
  };
}

export function columnOf({ x, w }) {
  const index = Math.floor((x + w / 2) / BOARD.columnWidth);
  return BOARD.columns[clamp(index, 0, BOARD.columns.length - 1)];
}

const byItem = (leases) => Object.fromEntries(leases.map(({ itemId, by }) => [itemId, by]));

function without(map, key) {
  const rest = { ...map };
  delete rest[key];
  return rest;
}

// clockOffset turns this browser's Date.now() into the server's clock for the timer.
const boardOf = (board, now) => ({ ...board, clockOffset: board.serverNow - now });

export function initialState(welcome, now = Date.now()) {
  return {
    me: welcome.participantId,
    board: boardOf(welcome.board, now),
    team: welcome.team,
    revision: welcome.revision,
    items: Object.fromEntries(welcome.items.map((item) => [item.id, item])),
    activity: welcome.activity.slice(-MAX_ACTIVITY),
    holds: byItem(welcome.holds),
    edits: byItem(welcome.edits),
    deleted: Object.fromEntries(welcome.deleted.map((item) => [item.id, item])),
    drags: {},
    connected: true,
  };
}

// Between a disconnect and the next welcome nothing may change the board: the socket
// would drop the message silently. Every mutation control asks this one predicate.
export const canMutate = (state) => state?.connected === true;
export const disconnected = (state) => ({ ...state, connected: false });

// Deleted items this session may restore: newest deletion first, then id.
export function restorable(state) {
  return Object.values(state.deleted).sort(
    (a, b) => b.deletedAt - a.deletedAt || (a.id < b.id ? -1 : Number(a.id > b.id)),
  );
}

// A restore the server refused as `gone`: that note is purged for good.
export const forgetDeleted = (state, id) => ({ ...state, deleted: without(state.deleted, id) });

export const isFacilitator = (state) =>
  state?.team.some((member) => member.id === state.me && member.isFacilitator) === true;

export const canChangeText = (state, item) => item.authorId === state.me || isFacilitator(state);

// Persisted geometry, unless another socket is dragging the item.
export function displayGeometry(state, itemId) {
  return state.drags[itemId] ?? state.items[itemId];
}

const revisionOf = (state, msg) => msg.rev ?? state.revision;

function putItem(state, msg) {
  const items = { ...state.items, [msg.item.id]: msg.item };
  return { ...state, items, revision: revisionOf(state, msg) };
}

function moveToDeleted(deleted, { item, purged = [] }) {
  const next = { ...deleted, [item.id]: item };
  for (const id of purged) delete next[id];
  return next;
}

function putItems(state, { items, rev }) {
  const next = { ...state.items };
  for (const item of items) next[item.id] = item;
  return { ...state, items: next, revision: rev ?? state.revision };
}

const HANDLERS = {
  board: (s, m) => ({ ...s, board: boardOf(m.board, Date.now()) }),
  items_moved: putItems,
  item_updated: putItem,
  item_created: putItem,
  item_edited: putItem,
  item_restored: (s, m) => ({ ...putItem(s, m), deleted: without(s.deleted, m.item.id) }),
  item_moved: (s, m) => ({ ...putItem(s, m), drags: without(s.drags, m.item.id) }),
  item_deleted: (s, m) => ({
    ...s,
    items: without(s.items, m.itemId),
    deleted: moveToDeleted(s.deleted, m),
    drags: without(s.drags, m.itemId),
    revision: revisionOf(s, m),
  }),
  held: (s, m) => ({ ...s, holds: { ...s.holds, [m.itemId]: m.by } }),
  released: (s, m) => ({
    ...s,
    holds: without(s.holds, m.itemId),
    drags: without(s.drags, m.itemId),
  }),
  editing: (s, m) => ({ ...s, edits: { ...s.edits, [m.itemId]: m.by } }),
  edit_ended: (s, m) => ({ ...s, edits: without(s.edits, m.itemId) }),
  dragging: (s, { itemId, x, y, w, h }) => ({
    ...s,
    drags: { ...s.drags, [itemId]: { x, y, w, h } },
  }),
  activity: (s, m) => ({ ...s, activity: [...s.activity, m.entry].slice(-MAX_ACTIVITY) }),
  team: (s, m) => ({ ...s, team: m.team }),
};

export function applyEvent(state, msg) {
  const handler = Object.hasOwn(HANDLERS, msg.type) ? HANDLERS[msg.type] : null;
  return handler ? handler(state, msg) : state;
}

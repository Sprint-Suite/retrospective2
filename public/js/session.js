// Browser-side credentials for boards. Values never leave this browser except
// in a ws hello body.
const PREFIX = 'retro.';
const TOKEN = `${PREFIX}token.`;
const FACIL = `${PREFIX}facil.`;
const BOARD = `${PREFIX}board.`;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const BOARD_ID = /^[A-Za-z0-9_-]{22}$/;
export const BOARD_LIFETIME_MS = 14 * 24 * 3600 * 1000;

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage full or blocked: the session still works until the tab closes.
  }
}

function remove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing stored to remove.
  }
}

function readJson(key) {
  try {
    const value = JSON.parse(read(key));
    return value !== null && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

export function isBoardId(value) {
  return BOARD_ID.test(value);
}

// Must run before anything that can yield: the secrets leave the address bar
// and history entry at once. `malformed` is true when a fragment was present
// but did not hold a well-formed link.
export function readAndStripFragment() {
  const raw = location.hash.slice(1);
  if (location.href.includes('#')) {
    history.replaceState(history.state, '', location.pathname + location.search);
  }
  if (!raw) return {};
  const params = new URLSearchParams(raw);
  const t = params.get('t');
  const f = params.get('f');
  const bad = (value) => value !== null && !SECRET.test(value);
  if ((t === null && f === null) || bad(t) || bad(f)) return { malformed: true };
  if (f === null) return { teamSecret: t };
  return t === null ? { facilitatorSecret: f } : { teamSecret: t, facilitatorSecret: f };
}

export const loadToken = (boardId) => read(TOKEN + boardId);
export const saveToken = (boardId, token) => write(TOKEN + boardId, token);
export const clearToken = (boardId) => remove(TOKEN + boardId);

export const facilKey = (boardId) => FACIL + boardId;
export const loadFacil = (boardId) => readJson(FACIL + boardId);
export const saveFacil = (boardId, facil) => write(FACIL + boardId, JSON.stringify(facil));
export const clearFacil = (boardId) => remove(FACIL + boardId);

// Display-only details for the splash's "Your boards" list.
export const loadBoardInfo = (boardId) => readJson(BOARD + boardId);
export const saveBoardInfo = (boardId, info) => write(BOARD + boardId, JSON.stringify(info));
export const forgetBoardInfo = (boardId) => remove(BOARD + boardId);

export function forgetBoard(boardId) {
  clearToken(boardId);
  clearFacil(boardId);
  forgetBoardInfo(boardId);
}

function storedKeys() {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX));
  } catch {
    return [];
  }
}

export function storedBoardIds() {
  const ids = storedKeys().map((k) => k.slice(k.indexOf('.', PREFIX.length) + 1));
  return [...new Set(ids)].filter(isBoardId);
}

function expiryOf(boardId) {
  const facil = loadFacil(boardId);
  const info = loadBoardInfo(boardId);
  return Number(facil?.expiresAt ?? info?.expiresAt ?? Infinity);
}

export function purgeExpired(now) {
  storedBoardIds()
    .filter((id) => expiryOf(id) <= now)
    .forEach(forgetBoard);
}

export function teamLink(boardId, teamSecret) {
  return `${location.origin}/b/${boardId}#t=${teamSecret}`;
}

// Pass teamSecret only when it is proven current; without it the link is `#f=…` alone.
export function facilitatorLink(boardId, facilitatorSecret, teamSecret) {
  const team = teamSecret ? `&t=${teamSecret}` : '';
  return `${location.origin}/b/${boardId}#f=${facilitatorSecret}${team}`;
}

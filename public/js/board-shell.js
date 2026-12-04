import {
  readAndStripFragment,
  isBoardId,
  purgeExpired,
  loadToken,
  saveToken,
  clearToken,
  loadFacil,
  saveFacil,
  clearFacil,
  loadBoardInfo,
  saveBoardInfo,
  forgetBoardInfo,
  forgetBoard,
  teamLink,
  facilitatorLink,
} from './session.js';
import { MAX_HELLOS, secretCandidate, firstAttempt, helloFor, afterInvalid } from './attempts.js';
import { renderBanner, renderTeam, renderError, setStatus, showOnly } from './board-view.js';
import { copyText, showToast } from './ui.js';
import { createLink } from './model/link.js';
import {
  applyChecked,
  applySecrets,
  mergeFragment,
  normalise,
  observe,
  unchecked,
  usable,
} from './model/links.js';
import {
  startBoard,
  boardMessage,
  boardDisconnected,
  sendBoard,
  onBoardState,
} from './canvas/board-canvas.js';
import { wireTimer } from './panels/timer.js';
import { wireFacilitator } from './panels/facilitator.js';

// First statement: secrets leave the address bar before anything can yield.
const fragment = readAndStripFragment();
const boardId = location.pathname.split('/').pop();

const RECONNECT_MS = [1000, 2000, 4000, 8000];
const REVOKED = 'Another facilitator regenerated the facilitator link';
const state = {
  attempt: null,
  hellos: 0,
  reconnects: 0,
  welcomed: false,
  failed: false,
  credentials: null,
  me: null,
  facil: null,
  token: null,
  secret: null,
  expiresAt: null,
  // Per check_links ref, the exact secrets it carried.
  checks: new Map(),
};
let controls = null;

function forgetInfoIfOrphaned() {
  if (!loadToken(boardId) && !loadFacil(boardId)) forgetBoardInfo(boardId);
}

function fail(code) {
  state.failed = true;
  if (code === 'expired' || code === 'removed') forgetBoard(boardId);
  if (code === 'invalid') forgetInfoIfOrphaned();
  renderError(code);
}

function clearProven(store) {
  if (store === 'token') {
    clearToken(boardId);
    state.token = null;
  }
  if (store === 'facil') clearFacil(boardId);
}

// Read-modify-write against storage, so a secret another tab replaced is never overwritten
// with an answer about the old one.
function updateFacil(change) {
  const next = change(normalise(loadFacil(boardId)));
  if (next) {
    state.facil = { ...next, expiresAt: state.expiresAt };
    saveFacil(boardId, state.facil);
  }
  controls?.refresh();
}

function dropFacil() {
  clearFacil(boardId);
  state.facil = null;
  state.secret = null;
  controls?.refresh();
}

function checkLinks() {
  const sent = unchecked(state.facil);
  if (sent) state.checks.set(sendBoard({ type: 'check_links', ...sent }), sent);
}

function onChecked(msg) {
  const sent = state.checks.get(msg.ref);
  if (!sent) return;
  state.checks.delete(msg.ref);
  updateFacil((facil) => facil && applyChecked(facil, sent, msg));
}

function onBoard(board) {
  updateFacil((facil) => facil && observe(facil, board.linkGen));
}

// A share refused `stale` carries the current generations; they move watermarks only.
function onStaleShare(linkGen) {
  updateFacil((facil) => observe(facil ?? normalise({}), linkGen));
}

// The generation a share must name: the newest any tab has seen. The server refuses a
// wrong one `stale`, so the floor of 1 only keeps the message well-formed.
function teamGen() {
  const facil = normalise(loadFacil(boardId)) ?? state.facil;
  return Math.max(1, facil?.teamSeen ?? 0);
}

function onRoleRevoked() {
  dropFacil();
  showToast(REVOKED);
}

// Before the first welcome, an `invalid` is attributed by retrying with fewer credentials.
function onInvalid() {
  if (state.welcomed) {
    clearProven('token');
    return fail('invalid');
  }
  const { clear, next } = afterInvalid(state.attempt, state.secret);
  clearProven(clear);
  if (!next || state.hellos >= MAX_HELLOS) return fail('invalid');
  return begin(next);
}

// A fragment's secrets are merged into storage on the first welcome only, unverified.
function remember({ participantToken, board }, first) {
  if (participantToken) {
    state.token = participantToken;
    saveToken(boardId, participantToken);
  }
  state.expiresAt = board.expiresAt;
  const carried = first ? state.attempt?.secret?.facil : null;
  if (carried) updateFacil((stored) => mergeFragment(stored, carried));
  onBoard(board);
  const createdAt = loadBoardInfo(boardId)?.createdAt ?? Date.now();
  saveBoardInfo(boardId, { name: board.name, expiresAt: board.expiresAt, createdAt });
}

// Losing the role clears only the facilitator secrets; the token still rejoins.
function renderTeamPanel(team) {
  const isFacilitator = team.some((p) => p.id === state.me && p.isFacilitator);
  if (!isFacilitator && loadFacil(boardId)) dropFacil();
  renderTeam(team, state.me, isFacilitator ? (person) => controls.removePerson(person) : null);
  return isFacilitator;
}

function onWelcome(msg) {
  const first = !state.welcomed;
  state.welcomed = true;
  state.reconnects = 0;
  state.me = msg.participantId;
  state.checks.clear();
  remember(msg, first);
  renderBanner(msg.board);
  const isFacilitator = renderTeamPanel(msg.team);
  setStatus('live');
  showOnly('board-view');
  startBoard(msg, link);
  if (isFacilitator) checkLinks();
}

const HANDLERS = {
  welcome: onWelcome,
  team: (msg) => renderTeamPanel(msg.team),
  board: (msg) => onBoard(msg.board),
  secrets: (msg) => updateFacil((facil) => applySecrets(facil, msg)),
  links_checked: onChecked,
  error: (msg) => {
    if (msg.code === 'invalid') onInvalid();
    else if (msg.code === 'role_revoked') onRoleRevoked();
    else fail(msg.code);
  },
};

function onMessage(event) {
  let msg;
  try {
    msg = JSON.parse(event.data);
  } catch {
    return;
  }
  if (Object.hasOwn(HANDLERS, msg.type)) HANDLERS[msg.type](msg);
  boardMessage(msg);
}

// No credentials: the name prompt is up, so the refused socket closing is expected.
function onClose() {
  if (state.failed || !state.credentials) return;
  boardDisconnected();
  if (!state.welcomed || !state.token) {
    renderError('unreachable');
    return;
  }
  setStatus('reconnecting');
  const delay = RECONNECT_MS[Math.min(state.reconnects, RECONNECT_MS.length - 1)];
  state.reconnects += 1;
  setTimeout(() => connect({ participantToken: state.token }), delay);
}

function openSocket() {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${scheme}//${location.host}/ws`);
  const hello = { type: 'hello', boardId, ...state.credentials };
  ws.addEventListener('open', () => ws.send(JSON.stringify(hello)));
  return ws;
}

const link = createLink({ open: openSocket, onMessage, onClose });

function connect(credentials) {
  if (!state.welcomed) state.hellos += 1;
  state.credentials = credentials;
  link.connect();
}

// A hello without a token creates a participant, so it needs a name first.
function begin(attempt) {
  state.attempt = attempt;
  const hello = helloFor(attempt);
  if (attempt.token) return connect(hello);
  state.credentials = null;
  showOnly('name-prompt');
  document.getElementById('join-as-facilitator').hidden = hello.facilitatorSecret === undefined;
  return document.getElementById('join-name').focus();
}

function wireNameForm() {
  const input = document.getElementById('join-name');
  document.getElementById('name-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) return input.focus();
    showOnly('connecting');
    return connect({ ...helloFor(state.attempt), name });
  });
}

function copyInvite(copied = 'Team link copied', failed) {
  if (!usable(state.facil).team) return;
  copyText(teamLink(boardId, state.facil.teamSecret), copied, failed);
}

function copyFacilitator(failed) {
  const proven = usable(state.facil);
  if (!proven.facilitator) return;
  const { facilitatorSecret, teamSecret } = state.facil;
  const link = facilitatorLink(boardId, facilitatorSecret, proven.team ? teamSecret : null);
  copyText(link, 'Facilitator link copied. Keep it private.', failed);
}

function wirePanels() {
  wireTimer({ send: sendBoard, onBoardState });
  controls = wireFacilitator({
    send: sendBoard,
    onBoardState,
    links: () => usable(state.facil),
    copyInvite,
    copyFacilitator,
    teamGen,
    onStaleShare,
  });
}

function bookmarkExpired(now) {
  const expiresAt = loadBoardInfo(boardId)?.expiresAt;
  return typeof expiresAt === 'number' && expiresAt <= now;
}

function halt(code) {
  state.failed = true;
  renderError(code);
}

function start() {
  // A link pasted over this page differs only in its fragment, so it does not reload by itself.
  window.addEventListener('hashchange', () => location.reload());
  const now = Date.now();
  const expired = isBoardId(boardId) && bookmarkExpired(now);
  purgeExpired(now);
  if (expired) return halt('expired');
  if (fragment.malformed || !isBoardId(boardId)) return halt('invalid');
  state.token = loadToken(boardId);
  state.facil = normalise(loadFacil(boardId));
  state.secret = secretCandidate(fragment, state.facil);
  const attempt = firstAttempt(state.token, state.secret);
  if (!attempt) return halt('invalid');
  wirePanels();
  wireNameForm();
  return begin(attempt);
}

start();

import {
  readAndStripFragment,
  isBoardId,
  purgeExpired,
  loadToken,
  saveToken,
  clearToken,
  loadFacil,
  saveFacil,
  loadBoardInfo,
  saveBoardInfo,
  forgetBoardInfo,
  forgetBoard,
  teamLink,
  facilitatorLink,
  facilKey,
} from './session.js';
import { createFacilStore } from './facil-store.js';
import { MAX_HELLOS, secretCandidate, firstAttempt, helloFor, afterInvalid } from './attempts.js';
import { renderBanner, renderTeam, renderError, setStatus, showOnly } from './board-view.js';
import { copyText, showToast } from './ui.js';
import { createLink } from './model/link.js';
import {
  applyChecked,
  applySecrets,
  copyable,
  hasSecrets,
  mergeFragment,
  normalise,
  observe,
  shareGen,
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
import { wireExport } from './panels/export.js';
import { wireBoardOptions } from './panels/board-options.js';
import { wireTeamMenu } from './panels/team-menu.js';
import { wireTeamPanel } from './panels/team-panel.js';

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
  // Per check_links ref, the exact secrets it carried; and the newest link generations this
  // tab has had from the server (board, secrets, links_checked or stale).
  checks: new Map(),
  boardGen: null,
  team: [],
};
let controls = null;
let teamUi = null;

function forgetInfoIfOrphaned() {
  if (!loadToken(boardId) && !loadFacil(boardId)) forgetBoardInfo(boardId);
}

function fail(code) {
  state.failed = true;
  if (['expired', 'removed', 'deleted'].includes(code)) forgetBoard(boardId);
  if (code === 'invalid') forgetInfoIfOrphaned();
  renderError(code);
}

function clearProven(store) {
  if (store === 'token') {
    clearToken(boardId);
    state.token = null;
  }
  if (store === 'facil') dropFacil();
}

const facilStore = createFacilStore({
  locks: navigator.locks,
  name: facilKey(boardId),
  load: () => loadFacil(boardId),
  save: (facil) => saveFacil(boardId, { ...facil, expiresAt: state.expiresAt }),
  // Test hook: an e2e test holds this tab between its read and its write.
  pause: () => window.__facilDelay?.(),
});
const settled = () => facilStore?.settled() ?? Promise.resolve();

function refreshFrom(stored) {
  state.facil = stored;
  controls?.refresh();
}

// Every change to the stored link secrets goes through the store, so a secret another tab
// replaced is never overwritten with an answer about the old one. Without Web Locks nothing
// is stored.
const refreshWritten = (written) =>
  refreshFrom(written && { ...written, expiresAt: state.expiresAt });

function updateFacil(change) {
  if (!facilStore) return Promise.resolve();
  return facilStore.update(change).then(refreshWritten);
}

// A change that can store secrets, tied to the epoch stored when its message arrived.
function updateSecrets(change) {
  if (!facilStore) return Promise.resolve();
  return facilStore.updateSecrets(facilStore.epoch(), change).then(refreshWritten);
}

function dropFacil() {
  state.secret = null;
  if (!facilStore) return Promise.resolve();
  return facilStore.clear().then(refreshWritten);
}

function checkLinks() {
  const sent = unchecked(state.facil);
  if (sent) state.checks.set(sendBoard({ type: 'check_links', ...sent }), sent);
}

function onChecked(msg) {
  const sent = state.checks.get(msg.ref);
  if (!sent) return;
  state.checks.delete(msg.ref);
  noteGen(msg.linkGen);
  updateSecrets((facil) => facil && applyChecked(facil, sent, msg));
}

function onBoard(board) {
  noteGen(board.linkGen);
  updateFacil((facil) => facil && observe(facil, board.linkGen));
}

// A share refused `stale` carries the current generations; they move watermarks only.
function onStaleShare(linkGen) {
  noteGen(linkGen);
  return updateSecrets((facil) => observe(facil ?? normalise({}), linkGen));
}

// Generations only rise, so the newest per link is the highest.
function noteGen(linkGen) {
  const was = state.boardGen ?? {};
  state.boardGen = {
    team: Math.max(was.team ?? 0, linkGen.team ?? 0),
    facilitator: Math.max(was.facilitator ?? 0, linkGen.facilitator ?? 0),
  };
}

const teamGen = () => shareGen(loadFacil(boardId), state.boardGen);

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
  if (carried) updateSecrets((stored) => mergeFragment(stored, carried));
  onBoard(board);
  const createdAt = loadBoardInfo(boardId)?.createdAt ?? Date.now();
  saveBoardInfo(boardId, { name: board.name, expiresAt: board.expiresAt, createdAt });
}

// Losing the role clears only the facilitator secrets; the token still rejoins.
const facilitatorIn = (team, id) => team.some((p) => p.id === id && p.isFacilitator);

function renderTeamPanel(team) {
  const isFacilitator = facilitatorIn(team, state.me);
  const holding = facilStore?.allowed() || hasSecrets(loadFacil(boardId));
  if (!isFacilitator && holding) dropFacil();
  state.team = team;
  teamUi.menu.rebuild(() => teamUi.panel.refresh(renderTeam(team, state.me, isFacilitator)));
  return isFacilitator;
}

function onWelcome(msg) {
  const first = !state.welcomed;
  state.welcomed = true;
  state.reconnects = 0;
  state.me = msg.participantId;
  state.checks.clear();
  // Only a welcome as facilitator lets this tab store link secrets again after a clear.
  if (facilitatorIn(msg.team, msg.participantId)) facilStore?.allow();
  remember(msg, first);
  renderBanner(msg.board);
  const isFacilitator = renderTeamPanel(msg.team);
  setStatus('live');
  showOnly('board-view');
  startBoard(msg, link);
  if (isFacilitator) settled().then(checkLinks);
}

const HANDLERS = {
  welcome: onWelcome,
  team: (msg) => renderTeamPanel(msg.team),
  board: (msg) => onBoard(msg.board),
  secrets: (msg) => {
    noteGen(msg.linkGen);
    updateSecrets((facil) => applySecrets(facil, msg));
  },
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

// A copy reads storage once, synchronously, so the clipboard write stays inside the click.
// A secret not current in storage and on this tab's board is not copied.
function readCopyable() {
  const stored = normalise(loadFacil(boardId));
  return { stored, can: copyable(stored, state.boardGen) };
}

function copyInvite(copied = 'Team link copied', failed) {
  const { stored, can } = readCopyable();
  if (!can.team) return refreshFrom(stored);
  return copyText(teamLink(boardId, stored.teamSecret), copied, failed);
}

function copyFacilitator(failed) {
  const { stored, can } = readCopyable();
  if (!can.facilitator) return refreshFrom(stored);
  const team = can.team ? stored.teamSecret : null;
  const link = facilitatorLink(boardId, stored.facilitatorSecret, team);
  return copyText(link, 'Facilitator link copied. Keep it private.', failed);
}

// Remove confirms in facilitator.js; focus then returns to the person's row.
function removePerson(id) {
  const person = state.team.find((p) => p.id === id);
  if (person) controls.removePerson(person).then(() => teamUi.menu.focusPerson(id));
}

function wireTeam() {
  const menu = wireTeamMenu({ onRemove: removePerson });
  teamUi = { menu, panel: wireTeamPanel({ onHide: menu.close }) };
}

function wirePanels() {
  wireTimer({ send: sendBoard, onBoardState });
  wireTeam();
  const options = wireBoardOptions();
  wireExport({ send: sendBoard, onBoardState, options });
  controls = wireFacilitator({
    send: sendBoard,
    onBoardState,
    options,
    links: () => usable(state.facil),
    copyInvite,
    copyFacilitator,
    teamGen,
    onStaleShare,
    settled,
    linksSupported: facilStore !== null,
  });
  window.addEventListener('storage', (event) => {
    if (event.key === facilKey(boardId)) refreshFrom(normalise(loadFacil(boardId)));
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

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
import { copyText } from './ui.js';
import { createLink } from './model/link.js';
import { startBoard, boardMessage, boardDisconnected } from './canvas/board-canvas.js';

// First statement: secrets leave the address bar before anything can yield.
const fragment = readAndStripFragment();
const boardId = location.pathname.split('/').pop();

const RECONNECT_MS = [1000, 2000, 4000, 8000];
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
};

function forgetInfoIfOrphaned() {
  if (!loadToken(boardId) && !loadFacil(boardId)) forgetBoardInfo(boardId);
}

function fail(code) {
  state.failed = true;
  if (code === 'expired') forgetBoard(boardId);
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

function remember({ participantToken, board }) {
  if (participantToken) {
    state.token = participantToken;
    saveToken(boardId, participantToken);
  }
  const carried = state.attempt?.secret?.facil;
  const facil = carried ?? loadFacil(boardId);
  if (facil) {
    state.facil = { ...facil, expiresAt: board.expiresAt };
    saveFacil(boardId, state.facil);
  }
  const createdAt = loadBoardInfo(boardId)?.createdAt ?? Date.now();
  saveBoardInfo(boardId, { name: board.name, expiresAt: board.expiresAt, createdAt });
}

function renderTeamPanel(team) {
  renderTeam(team, state.me);
  const isFacilitator = team.some((p) => p.id === state.me && p.isFacilitator);
  document.getElementById('facilitator-actions').hidden = !(isFacilitator && state.facil);
}

function onWelcome(msg) {
  state.welcomed = true;
  state.reconnects = 0;
  state.me = msg.participantId;
  remember(msg);
  renderBanner(msg.board);
  renderTeamPanel(msg.team);
  setStatus('live');
  showOnly('board-view');
  startBoard(msg, link);
}

function onMessage(event) {
  let msg;
  try {
    msg = JSON.parse(event.data);
  } catch {
    return;
  }
  if (msg.type === 'welcome') onWelcome(msg);
  else if (msg.type === 'team') renderTeamPanel(msg.team);
  else if (msg.type === 'error' && msg.code === 'invalid') onInvalid();
  else if (msg.type === 'error') fail(msg.code);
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

function wireFacilitatorActions() {
  document.getElementById('invite-button').addEventListener('click', () => {
    copyText(teamLink(boardId, state.facil.teamSecret), 'Team link copied');
  });
  document.getElementById('copy-facilitator-button').addEventListener('click', () => {
    copyText(facilitatorLink(boardId, state.facil), 'Facilitator link copied. Keep it private.');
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
  state.facil = loadFacil(boardId);
  state.secret = secretCandidate(fragment, state.facil);
  const attempt = firstAttempt(state.token, state.secret);
  if (!attempt) return halt('invalid');
  wireFacilitatorActions();
  wireNameForm();
  return begin(attempt);
}

start();

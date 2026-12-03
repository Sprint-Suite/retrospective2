import {
  readAndStripFragment,
  isBoardId,
  purgeExpired,
  loadToken,
  saveToken,
  loadFacil,
  saveFacil,
  loadBoardInfo,
  saveBoardInfo,
  forgetBoard,
  teamLink,
  facilitatorLink,
} from './session.js';
import { renderBanner, renderTeam, renderError, setStatus, showOnly } from './board-view.js';
import { copyText } from './ui.js';

// First statement: secrets leave the address bar before anything can yield.
const fragment = readAndStripFragment();
const boardId = location.pathname.split('/').pop();

const RECONNECT_MS = [1000, 2000, 4000, 8000];
const FORGET_ON = new Set(['invalid', 'expired']);
const state = { attempt: 0, welcomed: false, failed: false, me: null, facil: null, token: null };

// Decides the hello from the fragment and stored credentials.
function plan() {
  if (fragment.malformed || !isBoardId(boardId)) return { error: 'invalid' };
  const token = loadToken(boardId);
  const withToken = token ? { participantToken: token } : {};
  if (fragment.facilitatorSecret) {
    const facil = {
      teamSecret: fragment.teamSecret,
      facilitatorSecret: fragment.facilitatorSecret,
    };
    return { hello: { facilitatorSecret: facil.facilitatorSecret, ...withToken }, facil };
  }
  if (token) return { hello: withToken };
  if (fragment.teamSecret) return { hello: { teamSecret: fragment.teamSecret } };
  const facil = loadFacil(boardId);
  if (facil) return { hello: { facilitatorSecret: facil.facilitatorSecret }, facil };
  return { error: 'invalid' };
}

function needsName(hello) {
  return hello.participantToken === undefined;
}

function fail(code) {
  state.failed = true;
  if (FORGET_ON.has(code)) forgetBoard(boardId);
  renderError(code);
}

function remember({ participantToken, board }) {
  if (participantToken) {
    state.token = participantToken;
    saveToken(boardId, participantToken);
  }
  const facil = state.facil ?? loadFacil(boardId);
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
  state.attempt = 0;
  state.me = msg.participantId;
  remember(msg);
  renderBanner(msg.board);
  renderTeamPanel(msg.team);
  setStatus('live');
  showOnly('board-view');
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
  else if (msg.type === 'error') fail(msg.code);
}

function onClose() {
  if (state.failed) return;
  if (!state.welcomed || !state.token) {
    renderError('unreachable');
    return;
  }
  setStatus('reconnecting');
  const delay = RECONNECT_MS[Math.min(state.attempt, RECONNECT_MS.length - 1)];
  state.attempt += 1;
  setTimeout(() => connect({ participantToken: state.token }), delay);
}

function connect(credentials) {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${scheme}//${location.host}/ws`);
  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ type: 'hello', boardId, ...credentials }));
  });
  ws.addEventListener('message', onMessage);
  ws.addEventListener('close', onClose);
}

function askName(hello) {
  showOnly('name-prompt');
  document.getElementById('join-as-facilitator').hidden = hello.facilitatorSecret === undefined;
  const input = document.getElementById('join-name');
  input.focus();
  document.getElementById('name-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) return input.focus();
    showOnly('connecting');
    return connect({ ...hello, name });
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

function start() {
  // A link pasted over this page differs only in its fragment, so it does not reload by itself.
  window.addEventListener('hashchange', () => location.reload());
  purgeExpired(Date.now());
  const decided = plan();
  if (decided.error) {
    state.failed = true;
    return renderError(decided.error);
  }
  state.facil = decided.facil ?? loadFacil(boardId);
  state.token = decided.hello.participantToken ?? null;
  wireFacilitatorActions();
  if (needsName(decided.hello)) return askName(decided.hello);
  return connect(decided.hello);
}

start();

import {
  BOARD_LIFETIME_MS,
  purgeExpired,
  storedBoardIds,
  loadBoardInfo,
  saveBoardInfo,
  loadFacil,
  saveFacil,
  saveToken,
  teamLink,
  facilitatorLink,
} from './session.js';
import { mountTurnstile } from './turnstile.js';
import { copyText, formatDate, el } from './ui.js';

const CREATE_ERRORS = {
  invalid_request: 'Give the board a name and tell us yours.',
  turnstile_rejected: "We couldn't confirm you're human. Please try again.",
  turnstile_unavailable: 'The human check is unavailable right now. Try again in a minute.',
  rate_limited: 'Too many boards have been created from here. Try again later.',
  too_large: 'Those names are too long.',
};
const FALLBACK_ERROR = 'Something went wrong creating the board. Please try again.';

const $ = (id) => document.getElementById(id);
const state = { token: null, widget: null, busy: false };

function setError(message) {
  $('create-error').textContent = message;
  $('create-error').hidden = !message;
}

function syncButton() {
  const button = $('create-button');
  button.disabled = state.busy || !state.token;
  button.setAttribute('aria-busy', String(state.busy));
  $('create-label').textContent = state.busy ? 'Creating…' : 'Create board';
}

function boardItem(id) {
  const info = loadBoardInfo(id) ?? {};
  const item = el('li', 'saved-board');
  const text = el('div', 'saved-board__text');
  text.append(el('span', 'saved-board__name', info.name ?? 'Untitled board'));
  const role = loadFacil(id) ? 'Facilitator' : 'Team Member';
  const expiry = info.expiresAt ? ` · deleted ${formatDate(info.expiresAt)}` : '';
  text.append(el('span', 'saved-board__meta', role + expiry));
  const open = el('a', 'btn btn-ghost btn-sm', 'Open');
  open.href = `/b/${id}`;
  item.append(text, open);
  return item;
}

function renderYourBoards() {
  const ids = storedBoardIds().sort(
    (a, b) => (loadBoardInfo(b)?.createdAt ?? 0) - (loadBoardInfo(a)?.createdAt ?? 0),
  );
  $('your-boards-list').replaceChildren(...ids.map(boardItem));
  $('your-boards').hidden = ids.length === 0;
}

function remember(created, boardName) {
  const now = Date.now();
  const expiresAt = now + BOARD_LIFETIME_MS;
  const { boardId, teamSecret, facilitatorSecret, participantToken } = created;
  saveToken(boardId, participantToken);
  saveFacil(boardId, { teamSecret, facilitatorSecret, expiresAt });
  saveBoardInfo(boardId, { name: boardName, expiresAt, createdAt: now });
}

function showCreated(created) {
  const { boardId } = created;
  $('team-link').value = teamLink(boardId, created.teamSecret);
  $('facilitator-link').value = facilitatorLink(
    boardId,
    created.facilitatorSecret,
    created.teamSecret,
  );
  $('open-board').href = `/b/${boardId}`;
  $('create-panel').hidden = true;
  $('created-panel').hidden = false;
  $('created-title').focus();
}

async function postBoard(body) {
  const res = await fetch('/api/boards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return res.status === 201 ? { created: data } : { error: data.error };
}

function readForm() {
  return {
    boardName: $('board-name').value.trim(),
    yourName: $('your-name').value.trim(),
    turnstileToken: state.token,
  };
}

async function submit(event) {
  event.preventDefault();
  const body = readForm();
  if (!body.boardName || !body.yourName) return setError(CREATE_ERRORS.invalid_request);
  setError('');
  state.busy = true;
  syncButton();
  const result = await postBoard(body).catch(() => ({ error: null }));
  state.busy = false;
  if (result.created) {
    remember(result.created, body.boardName);
    renderYourBoards();
    return showCreated(result.created);
  }
  state.token = null;
  state.widget?.reset();
  syncButton();
  return setError(CREATE_ERRORS[result.error] ?? FALLBACK_ERROR);
}

function wireCopy(buttonId, inputId, confirmation) {
  $(buttonId).addEventListener('click', () => copyText($(inputId).value, confirmation));
}

// Loads Turnstile on the first interaction with the form, so tokens are issued only
// to people about to create a board (Cloudflare flags a widget whose tokens mostly
// never reach siteverify).
function mountOnFirstUse(form) {
  const begin = () => {
    form.removeEventListener('focusin', begin);
    form.removeEventListener('pointerdown', begin);
    startVerify();
  };
  form.addEventListener('focusin', begin);
  form.addEventListener('pointerdown', begin);
}

function start() {
  purgeExpired(Date.now());
  renderYourBoards();
  const form = $('create-form');
  form.addEventListener('submit', submit);
  wireCopy('copy-team-link', 'team-link', 'Team link copied');
  wireCopy('copy-facilitator-link', 'facilitator-link', 'Facilitator link copied');
  syncButton();
  mountOnFirstUse(form);
}

async function startVerify() {
  state.widget = await mountTurnstile($('turnstile-widget'), {
    onToken: (token) => {
      state.token = token;
      syncButton();
    },
    onExpired: () => {
      state.token = null;
      syncButton();
    },
    onUnavailable: () => setError(CREATE_ERRORS.turnstile_unavailable),
  });
}

start();

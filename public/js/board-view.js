// Rendering for the board shell. Every piece of user text goes through textContent.
import { formatDate, el } from './ui.js';

const LINK_INVALID = [
  "This link isn't valid",
  'Check you copied the whole link, or ask your facilitator to send it again.',
];
const ERRORS = {
  invalid: ["This link isn't valid, or the board has been deleted.", LINK_INVALID[1]],
  bad_message: LINK_INVALID,
  expired: [
    'This board has expired',
    'Boards are deleted automatically 14 days after they are created.',
  ],
  deleted: ['This board has been deleted', 'Everything on it is gone.'],
  locked: ['This board is locked', 'The facilitator has closed this board to new people.'],
  full: ['This board is full', 'Too many people are connected right now. Try again shortly.'],
  too_many_sockets: [
    'This board is open in too many tabs',
    'Close one of your other tabs on this board, then reload.',
  ],
  removed: [
    'You were removed from this board',
    'The facilitator removed you. Your notes stay on the board.',
  ],
  unreachable: [
    "We couldn't reach the board",
    'Check your connection, then reload the page to try again.',
  ],
};
const FALLBACK = ['Something went wrong', 'Reload the page to try again.'];
const SCREENS = ['connecting', 'name-prompt', 'board-view', 'error-view'];
const STATUS = { live: 'Live', reconnecting: 'Reconnecting…' };
const HEX = /^#[0-9a-f]{6}$/i;

const $ = (id) => document.getElementById(id);

export function showOnly(screen) {
  SCREENS.forEach((id) => {
    $(id).hidden = id !== screen;
  });
}

export function setStatus(status) {
  const pill = $('connection-status');
  pill.dataset.status = status;
  pill.textContent = STATUS[status];
}

export function renderError(code) {
  const [title, detail] = ERRORS[code] ?? FALLBACK;
  $('error-title').textContent = title;
  $('error-detail').textContent = detail;
  document.title = `${title} · Sprintretro`;
  $('connection-status').hidden = true;
  showOnly('error-view');
}

export function renderBanner(board) {
  $('board-title').textContent = board.name;
  $('board-expiry').textContent = `Deleted automatically on ${formatDate(board.expiresAt)}`;
  document.title = `${board.name} · Sprintretro`;
}

// The ⋯ trigger for the participant menu; team-menu.js handles its clicks by delegation.
function moreButton(person) {
  const button = el('button', 'lp-btn-outline fc-icon member-more', '⋯');
  const label = `Actions for ${person.name}`;
  button.type = 'button';
  button.dataset.personId = person.id;
  button.title = label;
  button.dataset.tip = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', 'team-menu');
  return button;
}

function roleText(person) {
  const role = person.isFacilitator ? 'Facilitator' : 'Team Member';
  return person.online ? role : `${role} · Offline`;
}

function member(person, me, canRemove) {
  const item = el('li', person.online ? 'member' : 'member is-offline');
  const dot = el('span', 'member-dot');
  if (HEX.test(person.colour)) dot.style.backgroundColor = person.colour;
  const text = el('span', 'member-text');
  const line = el('span', 'member-line');
  line.append(el('span', 'member-name', person.name));
  if (person.id === me) line.append(el('span', 'member-you', '(You)'));
  text.append(line, el('span', 'member-role', roleText(person)));
  item.append(dot, text);
  if (canRemove && person.id !== me) item.append(moreButton(person));
  return item;
}

// Online members first; the given order is kept within each group. Returns a copy.
export const teamOrder = (team) => [
  ...team.filter((p) => p.online),
  ...team.filter((p) => !p.online),
];

// With canRemove, every row but mine gets the participant menu's ⋯ trigger.
export function renderTeam(team, me, canRemove = false) {
  $('team-list').replaceChildren(...teamOrder(team).map((p) => member(p, me, canRemove)));
  const online = team.filter((p) => p.online).length;
  $('team-count').textContent = `${online} online`;
  return online;
}

// The Activity and Deleted-notes panel. Every piece of user text goes through textContent.
import { canChangeText, canMutate, restorable } from '../board-state.js';
import { refOf } from '../model/style.js';
import { el } from '../ui.js';

const SHOWN = 100;
const LABEL_CHARS = 40;
const HEX = /^#[0-9a-f]{6}$/i;
const COLUMN_NAMES = {
  keep: 'Keep Doing',
  stop: 'Stop Doing',
  start: 'Start Doing',
  actions: 'Actions',
};

const PHRASES = {
  joined: () => 'joined',
  created: (e) => `added ${e.ref}${e.detail?.from ? ` from ${e.detail.from}` : ''}`,
  edited: (e) => `edited ${e.ref}`,
  moved: (e) => `moved ${e.ref} to ${COLUMN_NAMES[e.detail?.to] ?? e.detail?.to}`,
  resized: (e) => `resized ${e.ref}`,
  deleted: (e) => `deleted ${e.ref}`,
  restored: (e) => `restored ${e.ref}`,
  tidied: () => 'tidied the board',
  untidied: () => 'undid the tidy',
  timer_started: () => 'started the timer',
  timer_paused: () => 'paused the timer',
  timer_reset: () => 'reset the timer',
  removed: (e) => `removed ${e.detail?.name ?? 'a member'}`,
  locked: () => 'locked the board',
  link_issued: () => 'issued a new team link',
};

export function describe(entry) {
  if (entry.kind === 'purged') {
    const count = entry.detail?.count ?? 0;
    return `${count} deleted ${count === 1 ? 'note' : 'notes'} removed permanently`;
  }
  const phrase = PHRASES[entry.kind];
  return phrase ? `${entry.actor.name} ${phrase(entry)}` : entry.actor.name;
}

// Deleted notes this person may restore, newest deletion first.
export const restoreList = (state) => restorable(state).filter((i) => canChangeText(state, i));

export function canRestoreEntry(state, entry) {
  const item = entry.kind === 'deleted' ? state.deleted[entry.itemId] : undefined;
  return item !== undefined && canChangeText(state, item);
}

export function deletedLabel(item) {
  const text = item.text.length > LABEL_CHARS ? `${item.text.slice(0, LABEL_CHARS)}…` : item.text;
  return `${refOf(item)} "${text}"`;
}

const clock = (at) =>
  new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function restoreButton(state, onRestore, itemId) {
  const button = el('button', 'lp-btn-outline act-restore', 'Restore');
  button.type = 'button';
  button.disabled = !canMutate(state);
  button.addEventListener('click', () => onRestore(itemId));
  return button;
}

function row(state, entry, onRestore) {
  const item = el('li', 'act-row');
  const dot = el('span', 'member-dot');
  if (HEX.test(entry.actor.colour)) dot.style.backgroundColor = entry.actor.colour;
  item.append(
    dot,
    el('span', 'act-text', describe(entry)),
    el('time', 'act-time', clock(entry.at)),
  );
  if (canRestoreEntry(state, entry)) item.append(restoreButton(state, onRestore, entry.itemId));
  return item;
}

function deletedRow(state, item, onRestore) {
  const line = el('li', 'act-row');
  line.append(el('span', 'act-text', deletedLabel(item)), restoreButton(state, onRestore, item.id));
  return line;
}

function buildPanel(root) {
  const activity = el('ul', 'act-list');
  const heading = el('h3', 'act-heading');
  const deleted = el('ul', 'act-list');
  const section = el('div', 'act-deleted');
  section.append(heading, deleted);
  root.replaceChildren(el('summary', 'act-summary', 'Activity'), activity, section);
  return { activity, heading, deleted };
}

// Rows are { key, sig, make }. A node whose key and sig are unchanged is kept where it is,
// so a list's scroll and a click half-way through on its button both survive the update.
function syncList(list, rows) {
  const wanted = new Map(rows.map(({ key, sig }) => [key, sig]));
  for (const node of [...list.children]) {
    if (wanted.get(node.dataset.key) !== node.dataset.sig) node.remove();
  }
  const kept = new Map([...list.children].map((node) => [node.dataset.key, node]));
  rows.forEach(({ key, sig, make }, index) => {
    const node = kept.get(key) ?? make();
    Object.assign(node.dataset, { key, sig });
    if (list.children[index] !== node) list.insertBefore(node, list.children[index] ?? null);
  });
}

const panels = new WeakMap();

export function renderActivity(root, state, { onRestore }) {
  if (!panels.has(root)) panels.set(root, buildPanel(root));
  const { activity, heading, deleted } = panels.get(root);
  const newest = state.activity.slice(-SHOWN).reverse();
  const online = canMutate(state);
  syncList(
    activity,
    newest.map((entry) => ({
      key: String(entry.id),
      sig: `${canRestoreEntry(state, entry)} ${online}`,
      make: () => row(state, entry, onRestore),
    })),
  );
  const items = restoreList(state);
  heading.textContent = `Deleted notes (${items.length})`;
  syncList(
    deleted,
    items.map((item) => ({
      key: item.id,
      sig: `${online} ${deletedLabel(item)}`,
      make: () => deletedRow(state, item, onRestore),
    })),
  );
}

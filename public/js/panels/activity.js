// The Activity and Deleted-notes panel. Every piece of user text goes through textContent.
import { canChangeText, restorable } from '../board-state.js';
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
  created: (e) => `added ${e.ref}`,
  edited: (e) => `edited ${e.ref}`,
  moved: (e) => `moved ${e.ref} to ${COLUMN_NAMES[e.detail?.to] ?? e.detail?.to}`,
  resized: (e) => `resized ${e.ref}`,
  deleted: (e) => `deleted ${e.ref}`,
  restored: (e) => `restored ${e.ref}`,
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

function restoreButton(onRestore, itemId) {
  const button = el('button', 'lp-btn-outline act-restore', 'Restore');
  button.type = 'button';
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
  if (canRestoreEntry(state, entry)) item.append(restoreButton(onRestore, entry.itemId));
  return item;
}

function deletedSection(state, onRestore) {
  const items = restoreList(state);
  const section = el('div', 'act-deleted');
  section.append(el('h3', 'act-heading', `Deleted notes (${items.length})`));
  const list = el('ul', 'act-list');
  for (const item of items) {
    const line = el('li', 'act-row');
    line.append(el('span', 'act-text', deletedLabel(item)), restoreButton(onRestore, item.id));
    list.append(line);
  }
  section.append(list);
  return section;
}

export function renderActivity(root, state, { onRestore }) {
  const list = el('ul', 'act-list');
  const newest = state.activity.slice(-SHOWN).reverse();
  list.append(...newest.map((entry) => row(state, entry, onRestore)));
  root.replaceChildren(
    el('summary', 'act-summary', 'Activity'),
    list,
    deletedSection(state, onRestore),
  );
}

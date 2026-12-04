// Action card text: owner and link lines. Pure: shared by the canvas and its tests.
import { columnOf } from '../board-state.js';

const EXCERPT = 40;
const LINK_LINES = 2;

function excerpt(text) {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > EXCERPT ? `${flat.slice(0, EXCERPT)}…` : flat;
}

function lineFor(state, { noteId, number }) {
  const note = state.items[noteId];
  if (!note) return { noteId, live: false, text: `↳ from #${number} (deleted)` };
  return { noteId, live: true, text: `↳ from #${number} "${excerpt(note.text)}"` };
}

// At most `max` link lines; any further links fold into one `+N more` line.
export function linkLines(state, action, max = LINK_LINES) {
  const shown = action.links.slice(0, max).map((link) => lineFor(state, link));
  const rest = action.links.length - shown.length;
  return rest > 0 ? [...shown, { noteId: null, live: false, text: `+${rest} more` }] : shown;
}

export const ownerLine = (action) => (action.owner ? `Owner: ${action.owner}` : null);

export function linkedActions(state, noteIds) {
  const wanted = new Set(noteIds);
  return Object.values(state.items)
    .filter((item) => item.kind === 'action' && item.links.some((l) => wanted.has(l.noteId)))
    .map((item) => item.id);
}

// The kind the Note tool creates where it is placed.
export const kindAt = (geometry) => (columnOf(geometry) === 'actions' ? 'action' : 'note');

// Changed ids plus the actions linking any added, changed or removed note: their link
// lines quote that note.
export function withLinkedActions(state, ids) {
  const touched = [...ids.added, ...ids.changed, ...ids.removed];
  const skip = new Set([...ids.added, ...ids.changed]);
  const extra = linkedActions(state, touched).filter((id) => !skip.has(id));
  return { ...ids, changed: [...ids.changed, ...extra] };
}

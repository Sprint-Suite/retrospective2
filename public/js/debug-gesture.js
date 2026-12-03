// Pure gesture and editor logic for the debug view. Each step returns the next
// gesture plus the messages to send; a null gesture shows persisted geometry.
import { clampGeometry } from './board-state.js';

const DRAG_INTERVAL_MS = 50;
export const STALE_MESSAGE = 'This note changed; copy your text';
export const BUSY_MESSAGE = 'Save or cancel your current note first';

const geometryOf = ({ x, y, w, h }) => ({ x, y, w, h });
const idle = (gesture) => ({ gesture, send: [] });
const releaseAt = (gesture, geometry) => ({
  type: 'release',
  itemId: gesture.itemId,
  ref: gesture.ref,
  ...geometryOf(geometry),
});

// Phases: pending (hold sent), active (held), abandoned (pointer up before held),
// releasing (release sent).
export function startGesture(item, ref, point) {
  const gesture = {
    itemId: item.id,
    ref,
    phase: 'pending',
    grab: { dx: point.x - item.x, dy: point.y - item.y },
    preview: null,
    sentAt: -Infinity,
  };
  return { gesture, send: [{ type: 'hold', itemId: item.id, ref }] };
}

export function moveGesture(gesture, point, item, now) {
  if (gesture.phase !== 'active') return idle(gesture);
  const at = { x: point.x - gesture.grab.dx, y: point.y - gesture.grab.dy };
  const preview = clampGeometry({ ...geometryOf(item), ...at });
  if (now - gesture.sentAt < DRAG_INTERVAL_MS) return idle({ ...gesture, preview });
  const drag = { type: 'drag', itemId: gesture.itemId, ...preview };
  return { gesture: { ...gesture, preview, sentAt: now }, send: [drag] };
}

// Pointer-up or pointercancel. A cancelled drag goes back to where it was.
export function endGesture(gesture, item, cancelled) {
  if (!item) return idle(null);
  if (gesture.phase === 'pending') return idle({ ...gesture, phase: 'abandoned' });
  if (gesture.phase !== 'active') return idle(gesture);
  const preview = cancelled ? null : gesture.preview;
  const send = [releaseAt(gesture, preview ?? item)];
  return { gesture: { ...gesture, phase: 'releasing', preview }, send };
}

function onHeld(gesture, msg, item) {
  if (msg.ref !== gesture.ref) return idle(gesture);
  if (gesture.phase === 'abandoned')
    return { gesture: null, send: item ? [releaseAt(gesture, item)] : [] };
  return idle({ ...gesture, phase: 'active' });
}

const ENDS_ON_RELEASED = ['active', 'releasing'];
const EVENTS = {
  held: onHeld,
  refused: (gesture, msg) => idle(msg.ref === gesture.ref ? null : gesture),
  released: (gesture) => idle(ENDS_ON_RELEASED.includes(gesture.phase) ? null : gesture),
  item_deleted: () => idle(null),
};

export function gestureEvent(gesture, msg, item) {
  if (!gesture || msg.itemId !== gesture.itemId || !Object.hasOwn(EVENTS, msg.type)) {
    return idle(gesture);
  }
  return EVENTS[msg.type](gesture, msg, item);
}

// opened is the text the editor started from; a textarea that differs is a dirty draft.
export function openEditor(item, ref) {
  const { id, version, text } = item;
  return { itemId: id, ref, version, draft: text, opened: text, notice: null };
}

// What opening `item` does, given the current editor and its textarea text. A dirty
// draft is never replaced: the same note keeps its original version, so a save over
// someone else's change is refused stale; another note is refused.
export function editorOpening(editor, text, item, ref) {
  if (editor === null || text === editor.opened) {
    return { action: 'open', editor: openEditor(item, ref) };
  }
  if (editor.itemId === item.id) return { action: 'keep', editor: { ...editor, ref } };
  return { action: 'refuse', editor: { ...editor, notice: BUSY_MESSAGE } };
}

// Our own save closes the editor; any refusal keeps the draft so nothing typed is lost.
export function editorEvent(editor, msg) {
  if (!editor || msg.ref !== editor.ref) return editor;
  if (msg.type === 'item_edited') return null;
  if (msg.type !== 'refused') return editor;
  const notice = msg.code === 'stale' ? STALE_MESSAGE : `Refused: ${msg.code}`;
  return { ...editor, notice };
}

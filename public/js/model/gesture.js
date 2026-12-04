// Pure gesture logic for moving or resizing one note. Each step returns the next
// gesture plus the messages to send; a null gesture shows persisted geometry.
// `settle: true` means the note should animate back to its persisted geometry.
import { clampToBoard } from './view.js';

const DRAG_INTERVAL_MS = 50;
const HEARTBEAT_MS = 3000;

const geometryOf = ({ x, y, w, h }) => ({ x, y, w, h });
const idle = (gesture, settle = false) => ({ gesture, send: [], settle });
const dragAt = (gesture) => ({ type: 'drag', itemId: gesture.itemId, ...gesture.preview });
const releaseAt = (gesture, geometry) => ({
  type: 'release',
  itemId: gesture.itemId,
  ref: gesture.ref,
  ...geometryOf(geometry),
});

// Phases: pending (hold sent), active (held), abandoned (pointer up before held),
// releasing (release sent).
export function startGesture(item, ref, kind) {
  const gesture = {
    itemId: item.id,
    ref,
    kind,
    phase: 'pending',
    preview: null,
    sentAt: -Infinity,
  };
  return { gesture, send: [{ type: 'hold', itemId: item.id, ref }] };
}

// While pending the preview moves locally; while active it is sent at most every 50 ms.
export function updateGesture(gesture, geometry, now) {
  if (gesture.phase !== 'pending' && gesture.phase !== 'active') return idle(gesture);
  const next = { ...gesture, preview: clampToBoard(geometry) };
  if (next.phase === 'pending' || now - next.sentAt < DRAG_INTERVAL_MS) return idle(next);
  return { gesture: { ...next, sentAt: now }, send: [dragAt(next)] };
}

// Keeps the server's 10 s hold alive while the pointer is held still.
export function heartbeat(gesture, now) {
  if (gesture?.phase !== 'active' || now - gesture.sentAt < HEARTBEAT_MS) return idle(gesture);
  return { gesture: { ...gesture, sentAt: now }, send: [dragAt(gesture)] };
}

// Pointer-up or pointercancel. A cancelled gesture goes back to where it was.
export function endGesture(gesture, item, cancelled) {
  if (!item) return idle(null, true);
  if (gesture.phase === 'pending') return idle({ ...gesture, phase: 'abandoned' }, true);
  if (gesture.phase !== 'active') return idle(gesture);
  const preview = cancelled ? null : gesture.preview;
  const send = [releaseAt(gesture, preview ?? item)];
  return { gesture: { ...gesture, phase: 'releasing', preview }, send, settle: cancelled };
}

function onHeld(gesture, msg, item) {
  if (msg.ref !== gesture.ref) return idle(gesture);
  if (gesture.phase === 'abandoned')
    return { ...idle(null), send: item ? [releaseAt(gesture, item)] : [] };
  const next = { ...gesture, phase: 'active', preview: gesture.preview ?? geometryOf(item) };
  return { gesture: next, send: [dragAt(next)], settle: false };
}

// `released` ends a gesture only once it is held; before pointer-up it means the hold lapsed.
function onReleased(gesture) {
  if (gesture.phase === 'releasing') return idle(null);
  return gesture.phase === 'active' ? idle(null, true) : idle(gesture);
}

const EVENTS = {
  held: onHeld,
  refused: (gesture, msg) => (msg.ref === gesture.ref ? idle(null, true) : idle(gesture)),
  released: onReleased,
  item_deleted: () => idle(null, true),
};

export function gestureEvent(gesture, msg, item) {
  if (!gesture || msg.itemId !== gesture.itemId || !Object.hasOwn(EVENTS, msg.type)) {
    return idle(gesture);
  }
  return EVENTS[msg.type](gesture, msg, item);
}

export const gestureDisconnected = (gesture) => ({ gesture: null, settle: gesture !== null });

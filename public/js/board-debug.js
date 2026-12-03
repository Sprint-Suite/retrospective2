// Stage 2 debug view: drives notes over the wire. Stage 3's canvas replaces it.
import { el } from './ui.js';
import {
  BOARD,
  applyEvent,
  clampGeometry,
  columnOf,
  displayGeometry,
  initialState,
} from './board-state.js';
import { endGesture, gestureEvent, moveGesture, startGesture } from './debug-gesture.js';
import { EditorPanel, button } from './debug-editor.js';

const MIN_BOX_HEIGHT = 900;
const SHOWN_ACTIVITY = 50;
const HEX = /^#[0-9a-f]{6}$/i;
const FRESH = { gesture: null, selected: null, armed: null };
let view = null;

const newRef = () => Math.random().toString(36).slice(2, 10);
const scale = () => view.els.box.clientWidth / BOARD.width;
const person = (id) => view.state.team.find((p) => p.id === id);
const refOf = (item) => `${item.kind === 'action' ? 'A' : '#'}${item.number}`;

function send(messages) {
  messages.forEach((m) => {
    if (view.ws.readyState === WebSocket.OPEN) view.ws.send(JSON.stringify(m));
  });
}

function boardPoint(event) {
  const rect = view.els.box.getBoundingClientRect();
  return { x: (event.clientX - rect.left) / scale(), y: (event.clientY - rect.top) / scale() };
}

function label(item) {
  const writer = view.state.edits[item.id];
  if (item.text || !writer || writer === view.state.me) return item.text;
  return `${person(writer)?.name ?? 'Someone'} is writing…`;
}

function geometryFor(item) {
  const { gesture } = view;
  if (gesture?.itemId === item.id && gesture.preview) return gesture.preview;
  return displayGeometry(view.state, item.id);
}

function itemNode(item) {
  const { x, y, w, h } = geometryFor(item);
  const s = scale();
  const node = el('div', item.id === view.selected ? 'dbg-item is-selected' : 'dbg-item');
  Object.assign(node.style, {
    left: `${x * s}px`,
    top: `${y * s}px`,
    width: `${w * s}px`,
    height: `${h * s}px`,
  });
  const colour = person(view.state.holds[item.id])?.colour;
  if (HEX.test(colour ?? '')) node.style.borderColor = colour;
  Object.assign(node.dataset, { id: item.id, column: columnOf({ x, w }) });
  if (view.gesture?.itemId === item.id) node.dataset.gesture = view.gesture.phase;
  if (view.state.edits[item.id]) node.dataset.editor = view.state.edits[item.id];
  node.append(el('span', 'dbg-ref', refOf(item)), el('span', 'dbg-text', label(item)));
  node.addEventListener('pointerdown', (event) => onPointerDown(event, item));
  return node;
}

function activityNode(entry) {
  const words = [entry.actor?.name, entry.kind, entry.ref].filter(Boolean).join(' ');
  const node = el('li', 'dbg-entry', words);
  if (entry.kind === 'deleted' && !view.state.items[entry.itemId]) {
    node.append(
      button('Restore', () => send([{ type: 'restore', itemId: entry.itemId, ref: newRef() }])),
    );
  }
  return node;
}

function render() {
  const items = Object.values(view.state.items);
  const bottom = Math.max(MIN_BOX_HEIGHT, ...items.map((i) => i.y + i.h + BOARD.standard.h));
  const { box, columns, activity, toolbar } = view.els;
  box.style.height = `${bottom * scale()}px`;
  box.replaceChildren(...columns, ...items.map(itemNode));
  box.classList.toggle('is-armed', view.armed !== null);
  const recent = view.state.activity.slice(-SHOWN_ACTIVITY).reverse();
  activity.replaceChildren(...recent.map(activityNode));
  const selected = Boolean(view.state.items[view.selected]);
  toolbar.querySelectorAll('[data-needs-selection]').forEach((b) => (b.disabled = !selected));
}

function advance(step) {
  view.gesture = step.gesture;
  send(step.send);
  render();
}

function onPointerDown(event, item) {
  if (view.armed || view.gesture) return;
  event.preventDefault();
  view.selected = item.id;
  advance(startGesture(item, newRef(), boardPoint(event)));
}

function onPointerMove(event) {
  const item = view?.gesture && view.state.items[view.gesture.itemId];
  if (!item) return;
  const step = moveGesture(view.gesture, boardPoint(event), item, performance.now());
  if (step.gesture !== view.gesture) advance(step);
}

function onPointerEnd(cancelled) {
  if (!view?.gesture) return;
  advance(endGesture(view.gesture, view.state.items[view.gesture.itemId], cancelled));
}

function onBoxClick(event) {
  if (!view.armed) return;
  const { x, y } = boardPoint(event);
  const { w, h } = BOARD.standard;
  view.createRef = newRef();
  const geometry = clampGeometry({ x: x - w / 2, y: y - h / 2, w, h });
  send([{ type: 'create', kind: view.armed, ref: view.createRef, ...geometry }]);
  view.armed = null;
  render();
}

function arm(kind) {
  view.armed = kind;
  render();
}

function buildToolbar() {
  const status = el('span', 'dbg-status');
  const edit = button('Edit', () =>
    view.els.editor.open(view.state.items[view.selected], newRef(), { ask: true }),
  );
  const remove = button('Delete', () =>
    send([{ type: 'delete', itemId: view.selected, ref: newRef() }]),
  );
  [edit, remove].forEach((b) => (b.dataset.needsSelection = ''));
  const toolbar = el('div', 'dbg-toolbar');
  toolbar.append(
    button('Add note', () => arm('note')),
    button('Add action', () => arm('action')),
    edit,
    remove,
    status,
  );
  return { toolbar, status };
}

function build(root) {
  const box = el('div', 'dbg-box');
  box.addEventListener('click', onBoxClick);
  const columns = BOARD.columns.map((name) => el('div', 'dbg-col', name));
  const activity = el('ul', 'dbg-activity');
  activity.setAttribute('aria-label', 'Activity');
  const editor = new EditorPanel(send, newRef);
  const parts = { box, columns, activity, editor, ...buildToolbar() };
  const heading = el('h2', 'dbg-heading', 'Activity');
  root.replaceChildren(parts.toolbar, box, editor.root, heading, activity);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', () => onPointerEnd(false));
  window.addEventListener('pointercancel', () => onPointerEnd(true));
  window.addEventListener('resize', () => render());
  return parts;
}

// Called on every welcome; a reconnect replaces the state but keeps an open draft.
export function startDebug(welcome, ws) {
  const els = view?.els ?? build(document.getElementById('debug-board'));
  view = { ws, els, state: initialState(welcome), ...FRESH };
  render();
}

function onCreated(item) {
  view.selected = item.id;
  view.els.editor.open(item, view.createRef, { ask: false });
}

export function debugMessage(msg) {
  if (!view) return;
  view.state = applyEvent(view.state, msg);
  if (msg.type === 'item_created' && msg.ref && msg.ref === view.createRef) onCreated(msg.item);
  else view.els.editor.onMessage(msg);
  if (msg.type === 'refused') view.els.status.textContent = `Refused: ${msg.code}`;
  advance(gestureEvent(view.gesture, msg, view.state.items[msg.itemId]));
}

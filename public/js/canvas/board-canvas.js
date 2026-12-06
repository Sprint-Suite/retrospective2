// The canvas board: owns the stage, the live board state and the test probe.
import {
  applyEvent,
  canChangeText,
  canMutate,
  columnOf,
  disconnected,
  forgetDeleted,
  initialState,
} from '../board-state.js';
import { showToast } from '../ui.js';
import { kindAt, withLinkedActions } from '../model/actions.js';
import { changedIds } from '../model/diff.js';
import { columnSlot } from '../model/slot.js';
import { refOf } from '../model/style.js';
import { boardHeight, focusColumn, revealRect, scaleOf, toScreen } from '../model/view.js';
import { FULL_MESSAGE, actionProbe, createActionControls } from './action-controls.js';
import { wireAddMenu, wireColumnHeaders } from './column-headers.js';
import { drawColumns } from './columns.js';
import { createDraftCard } from './draft-card.js';
import { EditorOverlay } from './editor-overlay.js';
import { wireInteraction } from './interaction.js';
import { wireDeleteKey } from './input.js';
import { createNoteMenu } from './note-menu.js';
import { renderActivity } from '../panels/activity.js';
import { NoteLayer } from './notes.js';
import { createStage } from './stage.js';
import { wireNoteTool } from './tool.js';
import { wireToolbar } from './toolbar.js';

const FONT_LOADS = ['400 18px "Hanken Grotesk"', '700 22px "Hanken Grotesk"'];

let board = null;
let session = { state: null, link: null };
let interaction = null;
let overlay = null;
let refs = 0;
let tool = null;
let headers = null;
let menu = null;
let actions = null;
const restores = new Set();
const listeners = [];

const ANIMATED = new Set(['item_deleted', 'item_restored']);
const PANEL_EVENTS = new Set(['activity', 'item_deleted', 'item_restored', 'team', 'welcome']);
const GONE_MESSAGE = 'That note was removed permanently';

const fontsReady = () =>
  Promise.all(FONT_LOADS.map((font) => document.fonts.load(font))).catch(() => undefined);

function resizeBoard() {
  const height = boardHeight(Object.values(session.state.items));
  if (height === board.height) return;
  board.height = height;
  board.stage.setBoardHeight(height);
  board.columns.setHeight(height);
}

const personOf = (id) => session.state.team.find((member) => member.id === id);

function itemByRef(ref) {
  return Object.values(session.state.items).find((item) => refOf(item) === ref);
}

// Client-pixel rectangle of the painted note, whatever the zoom and scroll.
function rectOf(ref) {
  const item = itemByRef(ref);
  const group = item && board.notes.node(item.id);
  if (!group) return null;
  const width = group.offsetX() * 2;
  const height = group.offsetY() * 2;
  const corner = { x: group.x() - group.offsetX(), y: group.y() - group.offsetY() };
  const origin = toScreen(board.stage.getView(), corner);
  const box = board.container.getBoundingClientRect();
  const s = scaleOf(board.stage.getView());
  return { x: box.left + origin.x, y: box.top + origin.y, width: width * s, height: height * s };
}

const send = (msg) => session.link?.send(msg);

const newRef = () => `b${(refs += 1)}`;

// For the banner panels: sends with a fresh ref and returns it.
export function sendBoard(msg) {
  const ref = newRef();
  send({ ...msg, ref });
  return ref;
}

// fn(state, msg) runs after every message the board is given, after each welcome, and with
// msg { type: 'disconnected' } when the socket goes.
export const onBoardState = (fn) => listeners.push(fn);
const notify = (msg) => listeners.forEach((fn) => fn(session.state, msg));

function paintedGeometry(ref) {
  const group = board.notes.node(itemByRef(ref)?.id);
  if (!group) return null;
  const w = group.offsetX() * 2;
  const h = group.offsetY() * 2;
  return { x: group.x() - w / 2, y: group.y() - h / 2, w, h };
}

function bodyOf(ref) {
  const item = itemByRef(ref);
  return (item && board.notes.node(item.id)?.findOne('.body')) || null;
}

// Opens a local draft at geometry, revealed and focused. False when no new note may start.
export function startDraft({ kind, geometry, returnFocus }) {
  if (!board || !overlay.canCreate() || !canMutate(session.state)) return false;
  const { stage, container } = board;
  const size = { width: container.clientWidth, height: container.clientHeight };
  stage.setView(revealRect(stage.getView(), geometry, size, stage.boardHeight()));
  overlay.openDraft({ kind, geometry }, returnFocus);
  return true;
}

const place = (geometry) =>
  startDraft({
    kind: kindAt(geometry),
    geometry,
    returnFocus: document.getElementById('note-tool'),
  });

// A draft in the first free slot of column index; focus returns to `from` when it closes.
function addTo(index, from) {
  tool.disarm();
  const geometry = columnSlot(Object.values(session.state.items), index);
  startDraft({ kind: kindAt(geometry), geometry, returnFocus: from });
}

function expand(index) {
  const { stage, container } = board;
  const size = { width: container.clientWidth, height: container.clientHeight };
  stage.setView(focusColumn(stage.getView(), index, size, stage.boardHeight()), { animate: true });
}

function restore(itemId) {
  const ref = newRef();
  restores.add(ref);
  send({ type: 'restore', itemId, ref });
}

function renderPanel() {
  const root = document.getElementById('activity-panel');
  if (root && session.state) renderActivity(root, session.state, { onRestore: restore });
}

// Every control that can change the board, after the connection comes or goes.
function refreshControls() {
  renderPanel();
  menu?.refresh();
  tool?.refresh();
  headers?.refresh();
  actions?.repaint();
}

function onRestoreRefused(msg) {
  if (msg.type !== 'refused' || !restores.delete(msg.ref)) return;
  if (msg.code === 'gone') {
    session.state = forgetDeleted(session.state, msg.itemId);
    renderPanel();
    showToast(GONE_MESSAGE);
  } else {
    showToast(msg.code === 'board_full' ? FULL_MESSAGE : 'The note could not be restored');
  }
}

function makeMenu(container, stage, notes) {
  const remove = (item) => send({ type: 'delete', itemId: item.id, ref: newRef() });
  const made = createNoteMenu({
    container,
    getState: () => session.state,
    selected: () => interaction.selected(),
    view: () => stage.getView(),
    shownAt: (id) => notes.shownAt(id),
    editing: (id) => overlay.editor?.itemId === id,
    onEdit: (item) => overlay.open(item, newRef()),
    onDelete: remove,
    onCreateAction: (item) => actions.createFrom(item.id),
    onOwner: (item) => actions.owner.open(item),
  });
  interaction.onSelect(made.refresh);
  stage.onViewChange(made.refresh);
  wireDeleteKey(made.deleteSelected);
  return made;
}

function render(prev, animate, fly = []) {
  const ids = withLinkedActions(session.state, changedIds(prev, session.state));
  board.notes.sync(session.state, ids, { animate, fly });
  resizeBoard();
  overlay.onView(board.stage.getView());
  menu?.refresh();
}

// Editor overlay against the painted text box, in CSS px (the spike's method).
function overlayDelta() {
  const area = board.container.querySelector('.cv-editor textarea');
  const body = overlay.editor && board.notes.node(overlay.editor.itemId)?.findOne('.body');
  if (!area || !body) return null;
  const r = area.getBoundingClientRect();
  const b = board.stage.stage.content.getBoundingClientRect();
  const t = body.getClientRect();
  return {
    dx: Math.abs(r.left - b.left - t.x),
    dy: Math.abs(r.top - b.top - t.y),
    dw: Math.abs(r.width - t.width),
    dh: Math.abs(r.height - t.height),
  };
}

const myColour = () => personOf(session.state.me)?.colour ?? '#f2f2f2';

function makeOverlay(container, stage, notes) {
  const paintDraft = createDraftCard(stage.layers.ui, myColour);
  const editor = new EditorOverlay(container, {
    send,
    newRef,
    drop: () => session.link?.drop(),
    locate: (id) => notes.shownAt(id),
    showBody: (id, visible) => notes.showBody(id, visible),
    changed: () => {
      paintDraft(editor.editor);
      tool?.refresh();
      headers?.refresh();
    },
  });
  stage.onViewChange((view) => editor.onView(view));
  notes.onSettled = (id) => editor.editor?.itemId === id && editor.onView(stage.getView());
  stage.stage.on('dblclick dbltap', (event) => {
    const item = session.state.items[event.target.findAncestor?.('.note', true)?.id()];
    const allowed = item && canMutate(session.state) && canChangeText(session.state, item);
    if (allowed) editor.open(item, newRef());
  });
  return editor;
}

// Read-only: rendered results only.
function makeProbe(stage) {
  return {
    view() {
      const { zoom, x, y } = stage.getView();
      return { scale: scaleOf(stage.getView()), zoom, x, y };
    },
    columns: () => headers.titles(),
    rect: rectOf,
    label: (ref) => bodyOf(ref)?.text() ?? null,
    font: (ref) => bodyOf(ref)?.fontSize() ?? null,
    holder: (ref) => session.state.holds[itemByRef(ref)?.id] ?? null,
    overlayDelta,
    ...actionProbe((ref) => board.notes.node(itemByRef(ref)?.id), board.container),
    geometry: paintedGeometry,
    column: (ref) => {
      const geometry = paintedGeometry(ref);
      return geometry && columnOf(geometry);
    },
  };
}

// The browser's "Leave site?" prompt while note text is not yet saved.
function guardUnload(event) {
  if (overlay.hasUnsaved()) event.preventDefault();
}

// Moves, resizes, and the drops that link a note or make an action from it.
function wireGestures({ stage, notes, columns, container }) {
  const getState = () => session.state;
  const created = (item, ref) => overlay.created(item, ref);
  actions = createActionControls({ stage, notes, container, getState, send, newRef, created });
  interaction = wireInteraction({
    ...{ stage, notes, columns, send, getState, newRef },
    onDrop: (id, geometry) => actions.outcome(id, geometry),
    onDropped: (id, outcome) => actions.dropped(id, outcome),
  });
}

// The Note tool with its "Add to…" menu, and the column headers' add and expand buttons.
function wireCreation({ stage, columns }) {
  const button = document.getElementById('note-tool');
  const online = () => canMutate(session.state);
  const canCreate = () => overlay.canCreate();
  const menu = wireAddMenu({
    button,
    menu: document.getElementById('add-menu'),
    onChoose: (index) => addTo(index, button),
    onEscape: () => {
      tool.disarm();
      button.focus();
    },
  });
  tool = wireNoteTool({
    ...{ stage, columns, button, menu, canCreate, online },
    ...{ colour: myColour, onPlace: place },
  });
  headers = wireColumnHeaders({
    ...{ stage, online, canAdd: canCreate, onAdd: addTo, onExpand: expand },
    root: document.getElementById('column-headers'),
  });
}

function build() {
  const container = document.getElementById('board-stage');
  const stage = createStage(container);
  const columns = drawColumns(stage.layers.bg);
  const notes = new NoteLayer(stage.layers, { person: personOf });
  board = { stage, columns, notes, container, height: null };
  wireToolbar(stage, container);
  overlay = makeOverlay(container, stage, notes);
  wireGestures(board);
  menu = makeMenu(container, stage, notes);
  wireCreation(board);
  window.addEventListener('beforeunload', guardUnload);
  window.retroBoard = makeProbe(stage);
  render(null, false);
}

// Called on every welcome: a reconnect replaces the state and keeps the stage.
export async function startBoard(welcome, link) {
  const prev = session.state;
  session = { state: initialState(welcome), link };
  notify(welcome);
  if (board) {
    render(prev, false);
    overlay.welcomed(session.state);
    refreshControls();
    return;
  }
  await fontsReady();
  if (!board) build();
  renderPanel();
}

export function boardMessage(msg) {
  if (!session.state) return;
  const prev = session.state;
  session.state = applyEvent(prev, msg);
  notify(msg);
  if (!board) return;
  render(
    prev,
    ANIMATED.has(msg.type) || actions.isOwnCreate(msg),
    msg.type === 'items_moved' ? msg.items : [],
  );
  interaction.onEvent(msg);
  overlay.onEvent(msg, session.state);
  actions.onEvent(msg);
  onRestoreRefused(msg);
  if (PANEL_EVENTS.has(msg.type)) renderPanel();
}

export function boardDisconnected() {
  restores.clear();
  if (session.state) {
    session.state = disconnected(session.state);
    notify({ type: 'disconnected' });
  }
  tool?.disarm();
  interaction?.disconnected();
  overlay?.disconnected();
  actions?.disconnected();
  if (board) refreshControls();
}

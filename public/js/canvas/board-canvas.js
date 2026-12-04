// The canvas board: owns the stage, the live board state and the test probe.
import { applyEvent, initialState } from '../board-state.js';
import { changedIds } from '../model/diff.js';
import { refOf } from '../model/style.js';
import { boardHeight, focusColumn, scaleOf, toScreen } from '../model/view.js';
import { drawColumns } from './columns.js';
import { wireInteraction } from './interaction.js';
import { NoteLayer } from './notes.js';
import { createStage } from './stage.js';
import { wireToolbar } from './toolbar.js';

const FONT_LOADS = ['400 18px "Hanken Grotesk"', '700 22px "Hanken Grotesk"'];

let board = null;
let session = { state: null, ws: null };
let interaction = null;
let refs = 0;

const ANIMATED = new Set(['item_deleted', 'item_restored']);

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

function send(msg) {
  if (session.ws?.readyState === WebSocket.OPEN) session.ws.send(JSON.stringify(msg));
}

const newRef = () => `b${(refs += 1)}`;

function bodyOf(ref) {
  const item = itemByRef(ref);
  return (item && board.notes.node(item.id)?.findOne('.body')) || null;
}

function render(prev, animate) {
  board.notes.sync(session.state, changedIds(prev, session.state), { animate });
  resizeBoard();
}

function build() {
  const container = document.getElementById('board-stage');
  const stage = createStage(container);
  const focus = (index) => {
    const size = { width: container.clientWidth, height: container.clientHeight };
    stage.setView(focusColumn(stage.getView(), index, size, stage.boardHeight()), {
      animate: true,
    });
  };
  const columns = drawColumns(stage.layers.bg, { onFocus: focus });
  const notes = new NoteLayer(stage.layers, { person: personOf });
  board = { stage, columns, notes, container, height: null };
  wireToolbar(stage, container);
  const getState = () => session.state;
  interaction = wireInteraction({ stage, notes, columns, send, getState, newRef });
  window.retroBoard = {
    view() {
      const { zoom, x, y } = stage.getView();
      return { scale: scaleOf(stage.getView()), zoom, x, y };
    },
    columns: () => columns.titles(),
    rect: rectOf,
    label: (ref) => bodyOf(ref)?.text() ?? null,
    font: (ref) => bodyOf(ref)?.fontSize() ?? null,
    holder: (ref) => session.state.holds[itemByRef(ref)?.id] ?? null,
  };
  render(null, false);
}

// Called on every welcome: a reconnect replaces the state and keeps the stage.
export async function startBoard(welcome, ws) {
  const prev = session.state;
  session = { state: initialState(welcome), ws };
  if (board) {
    render(prev, false);
    return;
  }
  await fontsReady();
  if (!board) build();
}

export function boardMessage(msg) {
  if (!session.state) return;
  const prev = session.state;
  session.state = applyEvent(prev, msg);
  if (!board) return;
  render(prev, ANIMATED.has(msg.type));
  interaction.onEvent(msg);
}

export function boardDisconnected() {
  session = { ...session, ws: null };
  interaction?.disconnected();
}

// The canvas board: owns the stage, the live board state and the test probe.
import { applyEvent, initialState } from '../board-state.js';
import { boardHeight, focusColumn, scaleOf } from '../model/view.js';
import { drawColumns } from './columns.js';
import { createStage } from './stage.js';
import { wireToolbar } from './toolbar.js';

const FONT_LOADS = ['400 18px "Hanken Grotesk"', '700 22px "Hanken Grotesk"'];

let board = null;
let session = { state: null, ws: null };

const fontsReady = () =>
  Promise.all(FONT_LOADS.map((font) => document.fonts.load(font))).catch(() => undefined);

function resizeBoard() {
  const height = boardHeight(Object.values(session.state.items));
  if (height === board.height) return;
  board.height = height;
  board.stage.setBoardHeight(height);
  board.columns.setHeight(height);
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
  board = { stage, columns, height: null };
  wireToolbar(stage, container);
  window.retroBoard = {
    view() {
      const { zoom, x, y } = stage.getView();
      return { scale: scaleOf(stage.getView()), zoom, x, y };
    },
    columns: () => columns.titles(),
  };
  resizeBoard();
}

// Called on every welcome: a reconnect replaces the state and keeps the stage.
export async function startBoard(welcome, ws) {
  session = { state: initialState(welcome), ws };
  if (board) return;
  await fontsReady();
  if (!board) build();
}

export function boardMessage(msg) {
  if (!session.state) return;
  session.state = applyEvent(session.state, msg);
  if (board) resizeBoard();
}

export function boardDisconnected() {
  session = { ...session, ws: null };
}

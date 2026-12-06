// The Note tool: a ghost note follows the pointer, and one click or tap places it.
import { Konva } from './konva.js';
import { BOARD, columnOf } from '../board-state.js';
import { clampToBoard } from '../model/view.js';

const GHOST = { opacity: 0.85, rotation: 3, shadowBlur: 18, shadowOpacity: 0.3 };
const BLOCKED_TITLE = 'Finish your current note first';
const OFFLINE_TITLE = 'Reconnecting…';
const MOVE_SLOP_PX = 6;
const { w: WIDTH, h: HEIGHT } = BOARD.standard;

const columnIndex = (geometry) => BOARD.columns.indexOf(columnOf(geometry));

// Disabled and title for a control that starts a new note.
export function addControlState(online, canCreate) {
  const allowed = online && canCreate;
  return { disabled: !allowed, title: online ? (allowed ? '' : BLOCKED_TITLE) : OFFLINE_TITLE };
}

function makeGhost(colour) {
  return new Konva.Rect({
    ...GHOST,
    width: WIDTH,
    height: HEIGHT,
    offsetX: WIDTH / 2,
    offsetY: HEIGHT / 2,
    cornerRadius: 4,
    fill: colour,
    listening: false,
    visible: false,
  });
}

class NoteTool {
  // stage is the stage API; colour() is the author's colour; onPlace(geometry) sends the create;
  // online() is false between a disconnect and the next welcome; menu is the "Add to…" menu.
  constructor({ stage, button, menu, columns, canCreate, online, colour, onPlace }) {
    Object.assign(this, { stage, button, menu, columns, canCreate, online, colour, onPlace });
    this.konva = stage.stage;
    this.ghost = null;
    this.down = null;
  }

  // withMenu: the keyboard armed it, so the "Add to…" menu opens too.
  arm(withMenu) {
    this.ghost = makeGhost(this.colour());
    this.stage.layers.ui.add(this.ghost);
    this.button.setAttribute('aria-pressed', 'true');
    this.konva.container().style.cursor = 'copy';
    if (withMenu) this.menu.open();
  }

  // A click with detail 0 came from Enter or Space, not a pointer. From the keyboard, an
  // armed tool whose menu is closed opens the menu rather than disarming.
  pressed(event) {
    const keyboard = event.detail === 0;
    if (!this.ghost) this.arm(keyboard);
    else if (keyboard && !this.menu.isOpen()) this.menu.open();
    else this.disarm();
  }

  disarm() {
    this.menu.close();
    this.ghost?.destroy();
    this.ghost = null;
    this.columns.highlight(null);
    this.button.setAttribute('aria-pressed', 'false');
    this.konva.container().style.cursor = 'grab';
    this.stage.layers.ui.batchDraw();
  }

  follow(event) {
    if (!this.ghost) return;
    const at = this.stage.boardPoint(event);
    this.ghost.position(at).visible(true);
    this.columns.highlight(columnIndex({ x: at.x - WIDTH / 2, w: WIDTH }));
    this.stage.layers.ui.batchDraw();
  }

  place(event) {
    const at = this.stage.boardPoint(event);
    this.disarm();
    this.onPlace(clampToBoard({ x: at.x - WIDTH / 2, y: at.y - HEIGHT / 2, w: WIDTH, h: HEIGHT }));
  }

  // A pointer that travelled since it went down was a pan, not a placement.
  released(event) {
    const { down } = this;
    this.down = null;
    if (!this.ghost || !down || event.button !== 0) return;
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) <= MOVE_SLOP_PX) {
      this.place(event);
    }
  }

  refresh() {
    const { disabled, title } = addControlState(this.online(), this.canCreate());
    Object.assign(this.button, { disabled, title });
    if (disabled && this.ghost) this.disarm();
  }

  // Capture phase, so an armed tool takes Esc before the board's fit-width handler. Esc in
  // the Team drawer or a menu belongs to them.
  onKey(event) {
    if (event.key !== 'Escape' || !this.ghost) return;
    if (event.target.closest?.('#team-panel.is-drawer, [role="menu"]')) return;
    event.stopPropagation();
    this.disarm();
  }

  wire() {
    const box = this.konva.container();
    this.button.addEventListener('click', (event) => this.pressed(event));
    box.addEventListener('pointermove', (event) => this.follow(event));
    box.addEventListener('pointerleave', () => this.ghost?.visible(false));
    box.addEventListener('pointerdown', (event) => {
      this.down = { x: event.clientX, y: event.clientY };
    });
    box.addEventListener('pointerup', (event) => this.released(event));
    document.addEventListener('keydown', (event) => this.onKey(event), true);
    this.refresh();
  }
}

export function wireNoteTool(options) {
  const tool = new NoteTool(options);
  tool.wire();
  return { disarm: () => tool.disarm(), refresh: () => tool.refresh() };
}

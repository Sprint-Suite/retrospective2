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
  // online() is false between a disconnect and the next welcome.
  constructor({ stage, button, columns, canCreate, online, colour, onPlace }) {
    Object.assign(this, { stage, button, columns, canCreate, online, colour, onPlace });
    this.konva = stage.stage;
    this.ghost = null;
    this.down = null;
  }

  arm() {
    this.ghost = makeGhost(this.colour());
    this.stage.layers.ui.add(this.ghost);
    this.button.setAttribute('aria-pressed', 'true');
    this.konva.container().style.cursor = 'copy';
  }

  disarm() {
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
    const online = this.online();
    const allowed = online && this.canCreate();
    this.button.disabled = !allowed;
    this.button.title = online ? (allowed ? '' : BLOCKED_TITLE) : OFFLINE_TITLE;
    if (!allowed && this.ghost) this.disarm();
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
    this.button.addEventListener('click', () => (this.ghost ? this.disarm() : this.arm()));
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

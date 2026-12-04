// The footer of an action card: an owner line and link lines, under a shortened body.
// Link lines and their × controls listen; board-canvas routes their clicks by name.
import { Konva } from './konva.js';
import { linkLines, ownerLine } from '../model/actions.js';
import { reducedMotion } from '../model/motion.js';

const FONT = '"Hanken Grotesk", system-ui, sans-serif';
const INK = '#1f2433';
const FOOTER_FONT = 11;
const STANDARD = { w: 180, h: 130 };
const LINE_HEIGHT = 1.3;
const INSET = 10;
// Room left at the bottom for the A-number label, and between body and footer.
const REF_ROOM = 18;
const BODY_GAP = 4;
const MAX_LINES = 3;
const PULSE_MS = 300;
const PULSES = 2;
const STATIC_FLASH_MS = 600;
const FLASH_WIDTH = 4;

const footerFont = ({ w, h }) => FOOTER_FONT * Math.min(w / STANDARD.w, h / STANDARD.h);

function linesOf(state, item) {
  const owner = ownerLine(item);
  const head = owner ? [{ kind: 'owner', text: owner }] : [];
  const room = MAX_LINES - head.length;
  const fits = item.links.length <= room;
  const links = linkLines(state, item, fits ? room : room - 1).map((line) => ({
    kind: line.noteId === null ? 'more' : 'link',
    ...line,
  }));
  return [...head, ...links];
}

function text(attrs) {
  return new Konva.Text({ fontFamily: FONT, fill: INK, wrap: 'none', ellipsis: true, ...attrs });
}

function shapesFor(line, removable) {
  if (line.kind !== 'link') return [text({ name: line.kind, text: line.text, listening: false })];
  const link = text({ name: 'link', text: line.text, noteId: line.noteId, listening: line.live });
  if (!removable) return [link];
  return [link, text({ name: 'unlink', text: '×', noteId: line.noteId, listening: true })];
}

// Lays the footer out for a card of size {w, h}; returns the height the body gives up.
export function layoutFooter(group, { w, h }) {
  const footer = group.findOne('.footer');
  const rows = footer ? footer.getAttr('rows') : 0;
  if (!rows) return 0;
  const size = footerFont({ w, h });
  const step = size * LINE_HEIGHT;
  const top = h - REF_ROOM - rows * step;
  let row = -1;
  for (const node of footer.getChildren()) {
    const removing = node.name() === 'unlink';
    if (!removing) row += 1;
    const width = removing ? size : w - 2 * INSET - (node.getAttr('trimmed') ? size * 1.5 : 0);
    const x = removing ? w - INSET - size : INSET;
    node.setAttrs({ x, y: top + row * step, width, fontSize: size });
  }
  return REF_ROOM + rows * step + BODY_GAP;
}

// Rebuilds the footer when its content changes. `removable` shows the × controls.
export function paintFooter(group, state, item, removable) {
  const lines = item.kind === 'action' ? linesOf(state, item) : [];
  const key = JSON.stringify([lines, removable]);
  const old = group.findOne('.footer');
  if (old?.getAttr('key') === key) return;
  old?.destroy();
  if (lines.length === 0) return;
  const footer = new Konva.Group({ name: 'footer', key, rows: lines.length });
  for (const line of lines) {
    const shapes = shapesFor(line, removable);
    if (shapes.length > 1) shapes[0].setAttr('trimmed', true);
    footer.add(...shapes);
  }
  group.add(footer);
}

// Two stroke pulses on a card, or one still highlight under reduced motion; then done().
export function flashCard(card, colour, done) {
  card.setAttrs({ stroke: colour, strokeWidth: 0 });
  if (reducedMotion()) {
    card.strokeWidth(FLASH_WIDTH);
    card.getLayer()?.batchDraw();
    setTimeout(done, STATIC_FLASH_MS);
    return;
  }
  const total = PULSE_MS * PULSES;
  const pulse = new Konva.Animation((frame) => {
    const k = Math.min(frame.time, total);
    card.strokeWidth(FLASH_WIDTH * Math.abs(Math.sin((Math.PI * k) / PULSE_MS)));
    if (frame.time < total) return;
    pulse.stop();
    done();
  }, card.getLayer());
  pulse.start();
}

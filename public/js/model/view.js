// Pure view maths. A view is { fit, zoom, x, y }: x and y are the scroll offset in
// screen pixels, and the scale from board units to pixels is fit * zoom.
import { BOARD, clampGeometry } from '../board-state.js';
import { fontFor, textBox } from './style.js';

export const HEADER_H = 56;
export const ZOOM = { min: 0.5, max: 3, step: 1.2 };
const MIN_BOARD_H = 1200;
const BOTTOM_ROOM = 300;
const FOCUS_MARGIN = 120;
const REVEAL_MARGIN = 40;
// A standard note's 18-unit text stays at least 12 px.
const MIN_FIT = 12 / 18;

const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);

export const fitScale = (viewportWidth) => Math.max(viewportWidth / BOARD.width, MIN_FIT);
export const scaleOf = (view) => view.fit * view.zoom;
export const easeOutCubic = (k) => 1 - (1 - k) ** 3;

export function clampView(view, viewport, boardHeight) {
  const s = scaleOf(view);
  const maxX = Math.max(0, BOARD.width * s - viewport.width);
  const maxY = Math.max(0, boardHeight * s - viewport.height);
  return { ...view, x: clamp(view.x, 0, maxX), y: clamp(view.y, 0, maxY) };
}

export function toBoard(view, point) {
  const s = scaleOf(view);
  return { x: (point.x + view.x) / s, y: (point.y + view.y) / s };
}

export function toScreen(view, point) {
  const s = scaleOf(view);
  return { x: point.x * s - view.x, y: point.y * s - view.y };
}

// limits is { viewport, boardHeight }.
export function zoomAbout(view, zoom, point, limits) {
  const anchor = toBoard(view, point);
  const next = { ...view, zoom: clamp(zoom, ZOOM.min, ZOOM.max) };
  const s = scaleOf(next);
  const moved = { ...next, x: anchor.x * s - point.x, y: anchor.y * s - point.y };
  return clampView(moved, limits.viewport, limits.boardHeight);
}

// Zoom and x are set; the board y at the viewport top stays where it was.
function showAt(view, zoom, boardX, limits) {
  const top = view.y / scaleOf(view);
  const next = { ...view, zoom: clamp(zoom, ZOOM.min, ZOOM.max) };
  const s = scaleOf(next);
  return clampView({ ...next, x: boardX * s, y: top * s }, limits.viewport, limits.boardHeight);
}

export function focusColumn(view, index, viewport, boardHeight) {
  const span = BOARD.columnWidth + 2 * FOCUS_MARGIN;
  const zoom = viewport.width / span / view.fit;
  const left = index * BOARD.columnWidth - FOCUS_MARGIN;
  return showAt(view, zoom, left, { viewport, boardHeight });
}

export function fitWidth(view, viewport, boardHeight) {
  return showAt(view, 1, 0, { viewport, boardHeight });
}

export function boardHeight(items) {
  const lowest = Math.max(0, ...items.map((item) => item.y + item.h));
  return Math.min(BOARD.maxHeight, Math.max(MIN_BOARD_H, lowest + BOTTOM_ROOM));
}

export function clampToBoard(geometry) {
  const clamped = clampGeometry(geometry);
  return { ...clamped, y: Math.max(HEADER_H, clamped.y) };
}

// The note's text box in container px: where the editor overlay sits.
export function overlayBox(view, geometry) {
  const s = scaleOf(view);
  const box = textBox(geometry);
  const at = toScreen(view, box);
  return {
    left: at.x,
    top: at.y,
    width: box.width * s,
    height: box.height * s,
    inset: (box.x - geometry.x) * s,
    fontSize: fontFor(geometry) * s,
  };
}

// The offset along one axis that brings [lo, hi] (screen px at offset 0) into a span.
function reveal(offset, lo, hi, span) {
  if (lo < offset) return lo;
  return hi > offset + span ? Math.min(lo, hi - span) : offset;
}

// The smallest pan that shows rect (board units) with a margin; zoom unchanged.
export function revealRect(view, rect, size, boardHeight) {
  const s = scaleOf(view);
  const m = REVEAL_MARGIN;
  const x = reveal(view.x, (rect.x - m) * s, (rect.x + rect.w + m) * s, size.width);
  const y = reveal(view.y, (rect.y - m) * s, (rect.y + rect.h + m) * s, size.height);
  if (x === view.x && y === view.y) return view;
  return clampView({ ...view, x, y }, size, boardHeight);
}

// Wheel, keyboard and drag-to-pan input for the board view. `ctl` is the stage's
// view controller: { view(), jump(view), fit(), zoomBy(factor, point), viewport() }.
import { ZOOM } from '../model/view.js';

const WHEEL_ZOOM_RATE = 0.002;
const LINE_PX = 16;
const KEY_FACTORS = { '=': ZOOM.step, '+': ZOOM.step, '-': 1 / ZOOM.step, _: 1 / ZOOM.step };
const NON_TEXT_INPUTS = new Set(['range', 'button', 'checkbox', 'radio', 'submit']);

export function inTextField(target) {
  if (!target || target.nodeType !== 1) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true;
  return target.tagName === 'INPUT' && !NON_TEXT_INPUTS.has(target.type);
}

function wheelDelta(event) {
  const unit = event.deltaMode === 1 ? LINE_PX : 1;
  return { x: event.deltaX * unit, y: event.deltaY * unit };
}

function localPoint(container, event) {
  const rect = container.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function onWheel(ctl, container, event) {
  event.preventDefault();
  const delta = wheelDelta(event);
  if (event.ctrlKey) {
    const factor = Math.exp(-delta.y * WHEEL_ZOOM_RATE);
    ctl.zoomBy(factor, localPoint(container, event));
    return;
  }
  const view = ctl.view();
  const sideways = event.shiftKey ? delta.x || delta.y : delta.x;
  const down = event.shiftKey ? 0 : delta.y;
  ctl.jump({ ...view, x: view.x + sideways, y: view.y + down });
}

function onKey(ctl, event) {
  if (event.ctrlKey || event.metaKey) {
    if (Object.hasOwn(KEY_FACTORS, event.key)) {
      event.preventDefault();
      const { width, height } = ctl.viewport();
      ctl.zoomBy(KEY_FACTORS[event.key], { x: width / 2, y: height / 2 });
    } else if (event.key === '0') {
      event.preventDefault();
      ctl.fit();
    }
    return;
  }
  if (event.key === 'Escape' && !inTextField(event.target)) ctl.fit();
}

// Movement before a press on empty board becomes a pan; below it, the press stays a click.
const PAN_SLOP = 4;

// A pointer-down on empty board (nothing listening under it) starts a pan. The pointer is
// captured only once it moves, because capture hides the pointer-up from Konva and a plain
// click on empty board must still reach it to clear the selection.
function wirePan(ctl, container, hitTest) {
  let pan = null;
  container.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || hitTest(localPoint(container, event))) return;
    pan = { id: event.pointerId, from: localPoint(container, event), view: ctl.view() };
    container.style.cursor = 'grabbing';
  });
  container.addEventListener('pointermove', (event) => {
    if (!pan || event.pointerId !== pan.id) return;
    const at = localPoint(container, event);
    const { view, from } = pan;
    const dx = at.x - from.x;
    const dy = at.y - from.y;
    if (!pan.captured && Math.hypot(dx, dy) < PAN_SLOP) return;
    ctl.jump({ ...view, x: view.x - dx, y: view.y - dy });
    if (pan.captured) return;
    pan.captured = true;
    container.setPointerCapture(event.pointerId);
  });
  const end = (event) => {
    if (!pan || event.pointerId !== pan.id) return;
    pan = null;
    container.style.cursor = 'grab';
  };
  container.addEventListener('pointerup', end);
  container.addEventListener('pointercancel', end);
}

export function wireInput(ctl, container, hitTest) {
  container.style.cursor = 'grab';
  container.addEventListener('wheel', (event) => onWheel(ctl, container, event), {
    passive: false,
  });
  document.addEventListener('keydown', (event) => onKey(ctl, event));
  wirePan(ctl, container, hitTest);
}

// Delete or Backspace outside a text field. The handler returns true when it acted, which
// also stops Backspace from navigating back.
export function wireDeleteKey(handler) {
  document.addEventListener('keydown', (event) => {
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const key = event.key === 'Delete' || event.key === 'Backspace';
    if (!plain || !key || inTextField(event.target)) return;
    if (handler()) event.preventDefault();
  });
}

// The Konva stage: four layers, the current view, and the input that changes it.
import { Konva } from './konva.js';
import { wireInput } from './input.js';
import {
  clampView,
  easeOutCubic,
  fitScale,
  fitWidth,
  scaleOf,
  toBoard,
  zoomAbout,
} from '../model/view.js';

const ANIMATION_MS = 350;
const MIN_BOARD_H = 1200;
const LAYER_NAMES = ['bg', 'notes', 'lift', 'ui'];
const AXES = ['zoom', 'x', 'y'];

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const sizeOf = (container) => ({ width: container.clientWidth, height: container.clientHeight });

function paint(core) {
  const s = scaleOf(core.view);
  for (const layer of Object.values(core.layers)) {
    layer.scale({ x: s, y: s });
    layer.position({ x: -core.view.x, y: -core.view.y });
  }
  core.stage.batchDraw();
  core.listeners.forEach((listener) => listener(core.view));
}

function jump(core, view) {
  cancelAnimationFrame(core.frame);
  core.animating = false;
  core.view = clampView(view, sizeOf(core.container), core.boardHeight);
  paint(core);
}

function animate(core, target) {
  const goal = clampView(target, sizeOf(core.container), core.boardHeight);
  if (reducedMotion()) {
    jump(core, goal);
    return;
  }
  cancelAnimationFrame(core.frame);
  core.animating = true;
  const from = core.view;
  const start = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - start) / ANIMATION_MS);
    const eased = easeOutCubic(k);
    const view = { ...from };
    for (const axis of AXES) view[axis] = from[axis] + (goal[axis] - from[axis]) * eased;
    core.view = clampView(k >= 1 ? goal : view, sizeOf(core.container), core.boardHeight);
    core.animating = k < 1;
    paint(core);
    if (k < 1) core.frame = requestAnimationFrame(step);
  };
  core.frame = requestAnimationFrame(step);
}

// Keeps the board point at the viewport's top-left in place across a resize.
function refit(core) {
  const size = sizeOf(core.container);
  if (!size.width || !size.height) return;
  const before = scaleOf(core.view);
  core.stage.size(size);
  const fit = fitScale(size.width);
  const k = (fit * core.view.zoom) / before;
  jump(core, { ...core.view, fit, x: core.view.x * k, y: core.view.y * k });
}

function controller(core) {
  const viewport = () => sizeOf(core.container);
  return {
    view: () => core.view,
    jump: (view) => jump(core, view),
    viewport,
    fit: () => animate(core, fitWidth(core.view, viewport(), core.boardHeight)),
    zoomBy: (factor, point) => {
      const zoom = core.view.zoom * factor;
      jump(
        core,
        zoomAbout(core.view, zoom, point, { viewport: viewport(), boardHeight: core.boardHeight }),
      );
    },
  };
}

function makeCore(container) {
  const size = sizeOf(container);
  const stage = new Konva.Stage({ container, ...size });
  const layers = Object.fromEntries(LAYER_NAMES.map((name) => [name, new Konva.Layer({ name })]));
  stage.add(...Object.values(layers));
  const view = { fit: fitScale(size.width), zoom: 1, x: 0, y: 0 };
  return {
    container,
    stage,
    layers,
    view,
    listeners: [],
    boardHeight: MIN_BOARD_H,
    frame: 0,
    animating: false,
  };
}

export function createStage(container) {
  const core = makeCore(container);
  const ctl = controller(core);
  const hitTest = (point) => Boolean(core.stage.getIntersection(point));
  wireInput(ctl, container, hitTest);
  new ResizeObserver(() => refit(core)).observe(container);
  return {
    stage: core.stage,
    layers: core.layers,
    getView: () => core.view,
    boardHeight: () => core.boardHeight,
    setView: (view, { animate: animated = false } = {}) =>
      animated ? animate(core, view) : jump(core, view),
    // A running animation clamps against the new height on its next frame.
    setBoardHeight: (height) => {
      if (height === core.boardHeight) return;
      core.boardHeight = height;
      if (!core.animating) jump(core, core.view);
    },
    boardPoint: (event) => {
      const rect = container.getBoundingClientRect();
      return toBoard(core.view, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    },
    onViewChange: (fn) => core.listeners.push(fn),
  };
}

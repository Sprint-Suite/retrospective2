// Pointer gestures on notes: a lifted Konva drag to move, a Transformer to resize,
// and the server hold each one needs. Gesture rules live in model/gesture.js.
import { Konva } from './konva.js';
import { BOARD, canMutate, columnOf } from '../board-state.js';
import {
  endGesture,
  gestureDisconnected,
  gestureEvent,
  heartbeat,
  startGesture,
  updateGesture,
} from '../model/gesture.js';
import { approach } from '../model/interp.js';
import { smoothing } from '../model/motion.js';
import { toBoard } from '../model/view.js';

const TRAIL_TAU_MS = 30;
const HEARTBEAT_TICK_MS = 1000;
const ANCHORS = [
  'top-left',
  'top-center',
  'top-right',
  'middle-right',
  'middle-left',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

const MOVE = { kind: 'move' };
const noteOf = (target) => target.findAncestor?.('.note', true) ?? null;
const itemOf = (ctx, id) => ctx.getState().items[id];

function apply(ctx, id, { gesture, send }) {
  if (gesture) ctx.entries.set(id, gesture);
  else ctx.entries.delete(id);
  send.forEach((msg) => ctx.send(msg));
}

function tick(ctx) {
  const now = performance.now();
  for (const [id, gesture] of ctx.entries) apply(ctx, id, heartbeat(gesture, now));
  if (ctx.entries.size === 0) {
    clearInterval(ctx.timer);
    ctx.timer = 0;
  }
}

function begin(ctx, id, kind) {
  const item = itemOf(ctx, id);
  if (!item || !canMutate(ctx.getState())) return false;
  apply(ctx, id, startGesture(item, ctx.newRef(), kind));
  ctx.current = id;
  ctx.target = ctx.notes.shownAt(id);
  ctx.notes.pin(id);
  if (!ctx.timer) ctx.timer = setInterval(() => tick(ctx), HEARTBEAT_TICK_MS);
  return true;
}

// The clamped preview for a geometry, or null once the gesture has ended.
function preview(ctx, id, geometry) {
  const gesture = ctx.entries.get(id);
  if (!gesture) return null;
  apply(ctx, id, updateGesture(gesture, geometry, performance.now()));
  return ctx.entries.get(id)?.preview ?? null;
}

// Stops whatever the pointer is doing to the current note, without deciding its fate.
function letGo(ctx) {
  const id = ctx.current;
  ctx.current = null;
  ctx.trail.stop();
  ctx.columns.highlight(null);
  ctx.notes.ringTarget(null);
  // The group the drag began with: a deleted note's group is no longer in the layer's map.
  const group = ctx.group;
  ctx.group = null;
  if (group?.isDragging()) group.stopDrag();
  if (ctx.transformer.isTransforming()) ctx.transformer.stopTransform();
  return id;
}

function dropOf(ctx, gesture, cancelled) {
  if (cancelled || gesture.kind !== 'move' || !gesture.preview) return MOVE;
  return ctx.onDrop(gesture.itemId, gesture.preview);
}

// Pointer-up, Konva dragend, transformend, pointercancel or focus loss. A drop that links
// or makes an action puts the note back where it was, then sends that.
function finish(ctx, cancelled) {
  if (ctx.current === null) return;
  const id = letGo(ctx);
  const gesture = ctx.entries.get(id);
  const item = itemOf(ctx, id);
  if (!gesture) return;
  const outcome = dropOf(ctx, gesture, cancelled);
  const ended = endGesture(gesture, item, cancelled || outcome.kind !== 'move');
  apply(ctx, id, ended);
  if (!ended.gesture) ctx.notes.unpin(id);
  else ctx.notes.settle(id, ended.settle ? item : (ended.gesture.preview ?? item));
  if (outcome.kind !== 'move') ctx.onDropped(id, outcome);
}

function onEvent(ctx, msg) {
  const id = msg.itemId ?? msg.item?.id;
  const gesture = ctx.entries.get(id);
  if (gesture) {
    const out = gestureEvent(gesture, msg, itemOf(ctx, id));
    if (out.settle && ctx.current === id) letGo(ctx);
    apply(ctx, id, out);
    if (!out.gesture) ctx.notes.unpin(id);
  }
  refreshSelection(ctx);
}

function disconnected(ctx) {
  if (ctx.current !== null) letGo(ctx);
  for (const [id, gesture] of ctx.entries) {
    apply(ctx, id, { ...gestureDisconnected(gesture), send: [] });
    ctx.notes.unpin(id);
  }
}

function highlightAt(ctx, id, geometry) {
  ctx.columns.highlight(BOARD.columns.indexOf(columnOf(geometry)));
  const outcome = ctx.onDrop(id, geometry);
  ctx.notes.ringTarget(outcome.kind === 'link' ? outcome.actionId : null);
}

// Konva would move the group to the pointer; the gesture keeps the target instead and the
// trail animation brings the painted note after it.
function boundDrag(ctx, id, group, pos) {
  const shown = ctx.notes.shownAt(id);
  if (!shown) return group.absolutePosition();
  const centre = toBoard(ctx.stage.getView(), pos);
  const geometry = { ...shown, x: centre.x - shown.w / 2, y: centre.y - shown.h / 2 };
  const next = preview(ctx, id, geometry);
  if (next) {
    ctx.target = next;
    highlightAt(ctx, id, next);
  }
  return group.absolutePosition();
}

function onDragStart(ctx, group) {
  const id = group.id();
  if (!begin(ctx, id, 'move')) {
    group.stopDrag();
    return;
  }
  ctx.notes.lift(id);
  group.dragBoundFunc((pos) => boundDrag(ctx, id, group, pos));
  ctx.group = group;
  ctx.trail.start();
}

function trailStep(ctx, frame) {
  const id = ctx.current;
  const shown = id === null ? null : ctx.notes.shownAt(id);
  if (!shown || !ctx.target) return false;
  ctx.notes.show(id, approach(shown, ctx.target, frame.timeDiff, smoothing(TRAIL_TAU_MS)));
  return true;
}

// Each Transformer step becomes a resize preview; the group is re-laid at that size.
function onTransform(ctx) {
  const group = ctx.transformer.nodes()[0];
  const id = group?.id();
  const shown = id && ctx.notes.shownAt(id);
  if (!shown) return;
  const w = shown.w * group.scaleX();
  const h = shown.h * group.scaleY();
  const geometry = { x: group.x() - w / 2, y: group.y() - h / 2, w, h };
  group.scale({ x: 1, y: 1 });
  ctx.notes.show(id, preview(ctx, id, geometry) ?? shown);
  ctx.transformer.forceUpdate();
}

function select(ctx, group) {
  const usable = group && group.draggable();
  ctx.transformer.nodes(usable ? [group] : []);
  ctx.transformer.getLayer().batchDraw();
  ctx.onSelect?.();
}

function refreshSelection(ctx) {
  const group = ctx.transformer.nodes()[0];
  if (!group) return;
  const live = ctx.notes.node(group.id()) === group;
  if (!live || !group.draggable()) select(ctx, null);
  else ctx.transformer.forceUpdate();
}

function makeTransformer(ctx) {
  const transformer = new Konva.Transformer({
    rotateEnabled: false,
    keepRatio: false,
    flipEnabled: false,
    ignoreStroke: true,
    enabledAnchors: ANCHORS,
  });
  transformer.on('transformstart', () => {
    const id = transformer.nodes()[0]?.id();
    if (!id || !begin(ctx, id, 'resize')) transformer.stopTransform();
  });
  transformer.on('transform', () => onTransform(ctx));
  transformer.on('transformend', () => finish(ctx, false));
  ctx.stage.layers.ui.add(transformer);
  return transformer;
}

function setCursor(ctx, event, entering) {
  const group = noteOf(event.target);
  if (!group) return;
  const cursor = group.draggable() ? 'move' : 'not-allowed';
  ctx.stage.stage.container().style.cursor = entering ? cursor : 'grab';
}

function wireStage(ctx) {
  const konva = ctx.stage.stage;
  const notes = (handler) => (event) => {
    const group = noteOf(event.target);
    if (group === event.target) handler(group);
  };
  konva.on(
    'dragstart',
    notes((group) => onDragStart(ctx, group)),
  );
  konva.on(
    'dragend',
    notes((group) => ctx.current === group.id() && finish(ctx, false)),
  );
  konva.on('click tap', (event) => {
    if (event.target === konva) select(ctx, null);
    else if (noteOf(event.target)) select(ctx, noteOf(event.target));
  });
  konva.on('mouseover', (event) => setCursor(ctx, event, true));
  konva.on('mouseout', (event) => setCursor(ctx, event, false));
  window.addEventListener('pointerup', () => finish(ctx, false));
  window.addEventListener('pointercancel', () => finish(ctx, true));
  // Focus loss can swallow the pointer-up, and the heartbeat would then renew the hold forever.
  window.addEventListener('blur', () => finish(ctx, true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') finish(ctx, true);
  });
}

// onDrop(id, geometry) is the drop's outcome (model/drop.js); onDropped(id, outcome) acts on
// a link or to_actions outcome once the note is on its way back.
export function wireInteraction(deps) {
  const ctx = { ...deps, entries: new Map() };
  Object.assign(ctx, { current: null, group: null, target: null, timer: 0 });
  ctx.trail = new Konva.Animation((frame) => trailStep(ctx, frame), ctx.stage.layers.lift);
  ctx.transformer = makeTransformer(ctx);
  wireStage(ctx);
  return {
    onEvent: (msg) => onEvent(ctx, msg),
    disconnected: () => disconnected(ctx),
    selected: () => ctx.transformer.nodes()[0]?.id() ?? null,
    onSelect: (fn) => {
      ctx.onSelect = fn;
    },
  };
}

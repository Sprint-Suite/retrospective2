// Note nodes: one Konva group per live item, created, updated and removed incrementally,
// plus their motion: lift, settle, and the smoothed path of another participant's drag.
import { Konva } from './konva.js';
import { layoutFooter, paintFooter } from './action-card.js';
import { canChangeText, canMutate } from '../board-state.js';
import { approach } from '../model/interp.js';
import { duration, smoothing } from '../model/motion.js';
import { fontFor, labelFor, refOf, shade, textBox } from '../model/style.js';

const FONT = '"Hanken Grotesk", system-ui, sans-serif';
const INK = '#1f2433';
const FALLBACK = '#dddddd';
const SHADE = 0.35;
const REF_SIZE = 11;
const POP = { scale: 0.6, seconds: 0.2 };
const LIFT = { scale: 1.05, rotation: 2.5, seconds: 0.15 };
const SETTLE_SECONDS = 0.25;
const FLIGHT_SECONDS = 0.35;
const REMOTE_TAU_MS = 60;
const FIELDS = ['x', 'y', 'w', 'h'];

const geometryOf = ({ x, y, w, h }) => ({ x, y, w, h });
const sameGeometry = (a, b) => FIELDS.every((key) => a[key] === b[key]);
const lerp = (from, to, k) =>
  Object.fromEntries(FIELDS.map((key) => [key, from[key] + (to[key] - from[key]) * k]));
const backOut = (k) => Konva.Easings.BackEaseOut(k, 0, 1, 1);
const easeOutCubic = (k) => 1 - (1 - k) ** 3;

const quiet = { listening: false };

function labels() {
  return [
    new Konva.Text({ name: 'ref', x: 10, fontSize: REF_SIZE, fontFamily: FONT, ...quiet }),
    new Konva.Text({
      name: 'body',
      fontFamily: FONT,
      lineHeight: 1.25,
      wrap: 'word',
      ellipsis: true,
      perfectDrawEnabled: false,
      ...quiet,
    }),
  ];
}

function build(id) {
  const group = new Konva.Group({ id, name: 'note', listening: true });
  const shadow = new Konva.Rect({
    name: 'shadow',
    x: 1,
    y: 3,
    fill: 'rgba(0,0,0,0.14)',
    cornerRadius: 5,
    ...quiet,
  });
  const card = new Konva.Rect({ name: 'card', cornerRadius: 4, perfectDrawEnabled: false });
  group.add(shadow, card, ...labels());
  return group;
}

// Groups rotate and scale about their centre, so the offset is half the size.
function place(group, { x, y, w, h }) {
  group.position({ x: x + w / 2, y: y + h / 2 });
  group.offset({ x: w / 2, y: h / 2 });
  group.findOne('.shadow').size({ width: w, height: h });
  group.findOne('.card').size({ width: w, height: h });
  group.findOne('.ref').y(h - 16);
  const box = textBox({ x: 0, y: 0, w, h });
  const footer = layoutFooter(group, { w, h });
  const height = footer ? h - box.y - footer : box.height;
  group.findOne('.body').setAttrs({ ...box, height, fontSize: fontFor({ w, h }) });
}

// The hold ring in the holder's colour, or the drop-target ring in the card's own.
function ringOf(state, item, { people, target }) {
  const holder = state.holds[item.id];
  if (holder !== undefined && holder !== state.me) return people(holder)?.colour ?? FALLBACK;
  return target === item.id ? (people(item.authorId)?.colour ?? FALLBACK) : null;
}

function paint(group, state, item, options) {
  const colour = options.people(item.authorId)?.colour ?? FALLBACK;
  const ring = ringOf(state, item, options);
  const held = state.holds[item.id] !== undefined && state.holds[item.id] !== state.me;
  group.findOne('.card').setAttrs({
    fill: colour,
    stroke: ring && shade(ring, SHADE),
    strokeWidth: ring ? 3 : 0,
  });
  group.draggable(!held);
  paintFooter(group, state, item, canMutate(state) && canChangeText(state, item));
  group.findOne('.ref').setAttrs({ text: refOf(item), fill: shade(colour, SHADE) });
  const label = labelFor(state, item);
  group.findOne('.body').setAttrs({
    text: label.text,
    fontStyle: label.writing ? 'italic' : 'normal',
    fill: label.writing ? shade(colour, SHADE) : INK,
  });
}

function liftShadow(card, lifted) {
  if (lifted) card.setAttrs({ shadowEnabled: true, shadowColor: '#000', shadowOpacity: 0.3 });
  card.to({
    shadowBlur: lifted ? 22 : 0,
    shadowOffsetY: lifted ? 10 : 0,
    duration: duration(lifted ? LIFT.seconds : SETTLE_SECONDS),
    onFinish: () => card.shadowEnabled(lifted),
  });
}

export class NoteLayer {
  constructor(layers, { person }) {
    this.layer = layers.notes;
    this.liftLayer = layers.lift;
    this.person = person;
    this.nodes = new Map();
    this.state = null;
    this.shown = new Map();
    this.pinned = new Set();
    this.settling = new Map();
    this.hidden = null;
    this.target = null;
    this.onSettled = () => undefined;
    this.motion = new Konva.Animation((frame) => this.step(frame), [layers.notes, layers.lift]);
  }

  node(id) {
    return this.nodes.get(id) ?? null;
  }

  shownAt(id) {
    return this.shown.get(id) ?? null;
  }

  // The editor overlay covers this note's text while it is open.
  showBody(id, visible) {
    if (!visible) this.hidden = id;
    else if (this.hidden === id) this.hidden = null;
    const body = this.nodes.get(id)?.findOne('.body');
    if (!body || body.visible() === visible) return;
    body.visible(visible);
    body.getLayer().batchDraw();
  }

  // `fly` lists items (in order) whose new geometry is reached by flyAll, not a settle.
  sync(state, ids, { animate = false, fly = [] } = {}) {
    this.state = state;
    const flown = new Set(fly.map((item) => item.id));
    ids.removed.forEach((id) => this.remove(id, { animate }));
    ids.added.forEach((id) => this.add(id, { animate }));
    ids.changed.forEach((id) => this.update(id, { move: !flown.has(id) }));
    this.flyAll(fly);
    this.layer.batchDraw();
  }

  // Rings the action a dragged note would link to; null clears it.
  ringTarget(id) {
    const before = this.target;
    if (before === id) return;
    this.target = id;
    [before, id].forEach((each) => each && this.update(each, { move: false }));
    this.layer.batchDraw();
  }

  update(id, { move = true } = {}) {
    const group = this.nodes.get(id);
    if (!group) return;
    paint(group, this.state, this.state.items[id], { people: this.person, target: this.target });
    if (this.shown.has(id)) place(group, this.shown.get(id));
    if (move) this.reposition(id);
  }

  // Flies notes to their targets in list order, each starting staggerMs after the last.
  flyAll(targets, { staggerMs = 25 } = {}) {
    const gap = smoothing(staggerMs);
    const ms = duration(FLIGHT_SECONDS) * 1000;
    const now = performance.now();
    let turn = 0;
    for (const target of targets) {
      const from = this.shown.get(target.id);
      if (!from || this.pinned.has(target.id)) continue;
      const start = now + turn * gap;
      this.settling.set(target.id, {
        from,
        target: geometryOf(target),
        start,
        ms,
        ease: easeOutCubic,
      });
      turn += 1;
    }
    if (turn > 0) this.run();
  }

  // Paints the note at a geometry now; the caller owns its motion.
  show(id, geometry) {
    const group = this.nodes.get(id);
    if (!group) return;
    const at = geometryOf(geometry);
    place(group, at);
    this.shown.set(id, at);
  }

  // A pinned note is driven by a local gesture, so state changes leave its geometry alone.
  pin(id) {
    this.pinned.add(id);
    this.settling.delete(id);
  }

  unpin(id) {
    this.pinned.delete(id);
    if (this.nodes.has(id)) this.reposition(id);
  }

  reposition(id) {
    const target = this.state.drags[id] ?? geometryOf(this.state.items[id]);
    if (!this.shown.has(id)) {
      this.show(id, target);
      return;
    }
    if (this.pinned.has(id)) return;
    if (this.state.drags[id]) {
      this.settling.delete(id);
      this.run();
      return;
    }
    const lifted = this.nodes.get(id).getLayer() === this.liftLayer;
    const still = !this.settling.has(id) && sameGeometry(this.shown.get(id), target);
    if (lifted || !still) this.settle(id, target);
  }

  lift(id) {
    const group = this.nodes.get(id);
    if (!group) return;
    this.settling.delete(id);
    group.moveTo(this.liftLayer);
    liftShadow(group.findOne('.card'), true);
    group.to({
      scaleX: LIFT.scale,
      scaleY: LIFT.scale,
      rotation: LIFT.rotation,
      duration: duration(LIFT.seconds),
    });
  }

  // Animates the note to a geometry and puts it down: unscaled, untilted, on the notes layer.
  settle(id, target) {
    const group = this.nodes.get(id);
    const running = this.settling.get(id);
    if (!group || (running && sameGeometry(running.target, target))) return;
    const seconds = duration(SETTLE_SECONDS);
    const from = this.shown.get(id) ?? target;
    const to = geometryOf(target);
    this.settling.set(id, { from, target: to, start: performance.now(), ms: seconds * 1000 });
    if (group.getLayer() === this.liftLayer) liftShadow(group.findOne('.card'), false);
    group.to({
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      duration: seconds,
      easing: Konva.Easings.BackEaseOut,
    });
    this.run();
  }

  run() {
    if (!this.motion.isRunning()) this.motion.start();
  }

  step(frame) {
    const now = performance.now();
    let busy = false;
    for (const [id, target] of Object.entries(this.state.drags)) {
      if (this.pinned.has(id) || !this.shown.has(id)) continue;
      this.show(id, approach(this.shown.get(id), target, frame.timeDiff, smoothing(REMOTE_TAU_MS)));
      busy = true;
    }
    for (const [id, run] of this.settling) {
      const k = Math.min(1, Math.max(0, (now - run.start) / run.ms));
      this.show(id, k < 1 ? lerp(run.from, run.target, (run.ease ?? backOut)(k)) : run.target);
      if (k < 1) busy = true;
      else this.ground(id);
    }
    if (!busy) this.motion.stop();
  }

  ground(id) {
    this.settling.delete(id);
    const group = this.nodes.get(id);
    if (group && group.getLayer() !== this.layer) group.moveTo(this.layer);
    this.onSettled(id);
  }

  add(id, { animate = false } = {}) {
    this.nodes.get(id)?.destroy();
    this.shown.delete(id);
    const group = build(id);
    this.nodes.set(id, group);
    this.layer.add(group);
    this.update(id);
    if (id === this.hidden) group.findOne('.body').visible(false);
    if (!animate) return;
    group.setAttrs({ scaleX: POP.scale, scaleY: POP.scale, opacity: 0 });
    group.to({
      scaleX: 1,
      scaleY: 1,
      opacity: 1,
      duration: duration(POP.seconds),
      easing: Konva.Easings.BackEaseOut,
    });
  }

  remove(id, { animate = false } = {}) {
    const group = this.nodes.get(id);
    if (!group) return;
    this.nodes.delete(id);
    this.shown.delete(id);
    this.settling.delete(id);
    this.pinned.delete(id);
    if (!animate) {
      group.destroy();
      return;
    }
    group.listening(false);
    group.to({
      scaleX: POP.scale,
      scaleY: POP.scale,
      opacity: 0,
      duration: duration(POP.seconds),
      onFinish: () => group.destroy(),
    });
  }
}

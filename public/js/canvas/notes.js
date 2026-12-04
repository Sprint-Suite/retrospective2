// Note nodes: one Konva group per live item, created, updated and removed incrementally.
import { Konva } from './konva.js';
import { displayGeometry } from '../board-state.js';
import { duration } from '../model/motion.js';
import { fontFor, labelFor, refOf, shade, textBox } from '../model/style.js';

const FONT = '"Hanken Grotesk", system-ui, sans-serif';
const INK = '#1f2433';
const FALLBACK = '#dddddd';
const SHADE = 0.35;
const REF_SIZE = 11;
const POP = { scale: 0.6, seconds: 0.2 };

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

function build() {
  const group = new Konva.Group({ listening: true });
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
  group.findOne('.body').setAttrs({ ...box, fontSize: fontFor({ w, h }) });
}

function paint(group, state, item, people) {
  const colour = people(item.authorId)?.colour ?? FALLBACK;
  const holder = state.holds[item.id];
  const ringed = holder !== undefined && holder !== state.me;
  const ring = ringed ? shade(people(holder)?.colour ?? FALLBACK, SHADE) : null;
  group.findOne('.card').setAttrs({ fill: colour, stroke: ring, strokeWidth: ringed ? 3 : 0 });
  group.findOne('.ref').setAttrs({ text: refOf(item), fill: shade(colour, SHADE) });
  const label = labelFor(state, item);
  group.findOne('.body').setAttrs({
    text: label.text,
    fontStyle: label.writing ? 'italic' : 'normal',
    fill: label.writing ? shade(colour, SHADE) : INK,
  });
}

export class NoteLayer {
  constructor(layers, { person }) {
    this.layer = layers.notes;
    this.person = person;
    this.nodes = new Map();
    this.state = null;
  }

  node(id) {
    return this.nodes.get(id) ?? null;
  }

  sync(state, ids, { animate = false } = {}) {
    this.state = state;
    ids.removed.forEach((id) => this.remove(id, { animate }));
    ids.added.forEach((id) => this.add(id, { animate }));
    ids.changed.forEach((id) => this.update(id));
    this.layer.batchDraw();
  }

  update(id) {
    const group = this.nodes.get(id);
    if (!group) return;
    place(group, displayGeometry(this.state, id));
    paint(group, this.state, this.state.items[id], this.person);
  }

  add(id, { animate }) {
    this.nodes.get(id)?.destroy();
    const group = build();
    this.nodes.set(id, group);
    this.layer.add(group);
    this.update(id);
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

  remove(id, { animate }) {
    const group = this.nodes.get(id);
    if (!group) return;
    this.nodes.delete(id);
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

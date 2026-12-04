// The four column backdrops: titles, header band, Focus hit areas and the drop tint.
import { Konva } from './konva.js';
import { BOARD } from '../board-state.js';
import { HEADER_H } from '../model/view.js';

export const COLUMN_TITLES = ['Keep Doing', 'Stop Doing', 'Start Doing', 'Actions'];
const FONT = '"Hanken Grotesk", system-ui, sans-serif';
const TITLE_SIZE = 22;
const FOCUS_SIZE = 32;
const PAD = 16;
const FOCUS_X = BOARD.columnWidth - PAD - FOCUS_SIZE;
const FOCUS_Y = (HEADER_H - FOCUS_SIZE) / 2;

const paintOf = (container, name) => getComputedStyle(container).getPropertyValue(name).trim();

function palette(container) {
  return {
    fill: paintOf(container, '--cv-column'),
    tint: paintOf(container, '--cv-column-tint'),
    band: paintOf(container, '--cv-band'),
    line: paintOf(container, '--cv-line'),
    title: paintOf(container, '--cv-title'),
    icon: paintOf(container, '--cv-icon'),
  };
}

function focusRect(index, onFocus) {
  const hit = new Konva.Rect({
    x: FOCUS_X,
    y: FOCUS_Y,
    width: FOCUS_SIZE,
    height: FOCUS_SIZE,
    cornerRadius: 6,
    fill: 'rgba(0,0,0,0.001)',
    name: 'focus-hit',
  });
  const cursor = (value) => () => {
    hit.getStage().container().style.cursor = value;
  };
  hit.on('click tap', () => onFocus(index));
  hit.on('mouseenter', cursor('pointer'));
  hit.on('mouseleave', cursor('grab'));
  return hit;
}

function focusGlyph(colours) {
  return new Konva.Text({
    x: FOCUS_X,
    y: FOCUS_Y,
    width: FOCUS_SIZE,
    height: FOCUS_SIZE,
    text: '⤢',
    fontSize: 20,
    fontFamily: FONT,
    fill: colours.icon,
    align: 'center',
    verticalAlign: 'middle',
    listening: false,
  });
}

function backdrop(colours) {
  const body = new Konva.Rect({
    width: BOARD.columnWidth,
    height: BOARD.maxHeight,
    fill: colours.fill,
    stroke: colours.line,
    strokeWidth: 1,
    strokeScaleEnabled: false,
    listening: false,
    name: 'column-body',
  });
  const band = new Konva.Rect({
    width: BOARD.columnWidth,
    height: HEADER_H,
    fill: colours.band,
    listening: false,
  });
  return [body, band];
}

function column(index, colours, onFocus) {
  const group = new Konva.Group({ x: index * BOARD.columnWidth });
  const title = new Konva.Text({
    x: PAD,
    y: (HEADER_H - TITLE_SIZE) / 2 - 2,
    text: COLUMN_TITLES[index],
    fontSize: TITLE_SIZE,
    fontStyle: 'bold',
    fontFamily: FONT,
    fill: colours.title,
    listening: false,
    name: 'column-title',
  });
  group.add(...backdrop(colours), title, focusRect(index, onFocus), focusGlyph(colours));
  return group;
}

export function drawColumns(layer, { onFocus }) {
  const colours = palette(layer.getStage().container());
  const groups = COLUMN_TITLES.map((_, index) => column(index, colours, onFocus));
  layer.add(...groups);
  const bodies = groups.map((group) => group.findOne('.column-body'));
  const paintBodies = (tinted) =>
    bodies.forEach((body, i) => body.fill(i === tinted ? colours.tint : colours.fill));
  return {
    titles: () => groups.map((group) => group.findOne('.column-title').text()),
    setHeight(height) {
      bodies.forEach((body) => body.height(height));
      layer.batchDraw();
    },
    highlight(index) {
      paintBodies(index);
      layer.batchDraw();
    },
  };
}

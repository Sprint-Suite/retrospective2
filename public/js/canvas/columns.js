// The four column backdrops: bodies, the blank header band and the drop tint. Titles and
// controls are HTML, in column-headers.js.
import { Konva } from './konva.js';
import { BOARD } from '../board-state.js';
import { HEADER_H } from '../model/view.js';

export const COLUMN_TITLES = ['Keep Doing', 'Stop Doing', 'Start Doing', 'Actions'];

const paintOf = (container, name) => getComputedStyle(container).getPropertyValue(name).trim();

function palette(container) {
  return {
    fill: paintOf(container, '--cv-column'),
    tint: paintOf(container, '--cv-column-tint'),
    band: paintOf(container, '--cv-band'),
    line: paintOf(container, '--cv-line'),
  };
}

function column(index, colours) {
  const group = new Konva.Group({ x: index * BOARD.columnWidth });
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
  group.add(body, band);
  return group;
}

export function drawColumns(layer) {
  const colours = palette(layer.getStage().container());
  const groups = COLUMN_TITLES.map((_, index) => column(index, colours));
  layer.add(...groups);
  const bodies = groups.map((group) => group.findOne('.column-body'));
  const paintBodies = (tinted) =>
    bodies.forEach((body, i) => body.fill(i === tinted ? colours.tint : colours.fill));
  return {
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

'use strict';

const GEOMETRY = {
  boardWidth: 1600,
  maxHeight: 24000,
  columnWidth: 400,
  columns: ['keep', 'stop', 'start', 'actions'],
  standard: { w: 180, h: 130 },
  min: { w: 90, h: 65 },
  max: { w: 540, h: 390 },
};

function columnOf({ x, w }) {
  const index = Math.floor((x + w / 2) / GEOMETRY.columnWidth);
  const last = GEOMETRY.columns.length - 1;
  return GEOMETRY.columns[Math.min(Math.max(index, 0), last)];
}

module.exports = { GEOMETRY, columnOf };

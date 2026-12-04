'use strict';
const { GEOMETRY, columnOf } = require('./geometry');

const { standard, columnWidth, columns } = GEOMETRY;
const PER_ROW = 2;
const LEFT = 13;
const GUTTER = 194;
const TOP = 72;
const ROW_HEIGHT = 146;

const sameGeometry = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

// Items must be in creation order. Returns only the items whose geometry changes.
function tidyLayout(items) {
  const placed = new Map(columns.map((name) => [name, 0]));
  const changes = [];
  for (const item of items) {
    const column = columnOf(item);
    const i = placed.get(column);
    placed.set(column, i + 1);
    const slot = {
      id: item.id,
      x: columns.indexOf(column) * columnWidth + LEFT + (i % PER_ROW) * GUTTER,
      y: TOP + Math.floor(i / PER_ROW) * ROW_HEIGHT,
      w: standard.w,
      h: standard.h,
    };
    if (!sameGeometry(item, slot)) changes.push(slot);
  }
  return changes;
}

// Returns true when there was an undo to clear.
function clearTidyUndo(db, boardId) {
  return (
    db
      .prepare('UPDATE boards SET tidy_undo = NULL WHERE id = ? AND tidy_undo IS NOT NULL')
      .run(boardId).changes > 0
  );
}

module.exports = { tidyLayout, clearTidyUndo };

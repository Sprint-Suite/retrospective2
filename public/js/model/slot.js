// Where a new note or action is offered in a column: the first free place in the Tidy grid.
const COLUMN_WIDTH = 400;
const COLUMNS = 4;
const SLOT = { w: 180, h: 130 };
const LEFT = 13;
const ACROSS = 194;
const TOP = 72;
const ROW = 146;
const BOARD_HEIGHT = 24000;
const GAP = 16;

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const columnIndex = ({ x, w }) =>
  Math.min(Math.max(Math.floor((x + w / 2) / COLUMN_WIDTH), 0), COLUMNS - 1);

// The first free grid slot in the column; with none free, just below its lowest item.
export function columnSlot(items, column) {
  const left = column * COLUMN_WIDTH + LEFT;
  for (let i = 0; TOP + Math.floor(i / 2) * ROW + SLOT.h <= BOARD_HEIGHT; i++) {
    const slot = { x: left + (i % 2) * ACROSS, y: TOP + Math.floor(i / 2) * ROW, ...SLOT };
    if (!items.some((item) => overlaps(slot, item))) return slot;
  }
  const lowest = Math.max(
    0,
    ...items.filter((item) => columnIndex(item) === column).map((item) => item.y + item.h),
  );
  return { x: left, y: Math.min(lowest + GAP, BOARD_HEIGHT - SLOT.h), ...SLOT };
}

// What a finished move of an item means: a plain move, a link to the action under the
// note's centre, or a new action made from a note brought into the Actions column.
import { columnOf } from '../board-state.js';

const MOVE = { kind: 'move' };

const contains = (rect, point) =>
  point.x >= rect.x &&
  point.x <= rect.x + rect.w &&
  point.y >= rect.y &&
  point.y <= rect.y + rect.h;

function actionUnder(state, itemId, point) {
  return Object.values(state.items).find(
    (item) => item.kind === 'action' && item.id !== itemId && contains(item, point),
  );
}

export function dropOutcome(state, itemId, geometry) {
  const item = state.items[itemId];
  if (!item || item.kind !== 'note') return MOVE;
  const centre = { x: geometry.x + geometry.w / 2, y: geometry.y + geometry.h / 2 };
  const target = actionUnder(state, itemId, centre);
  if (target) return { kind: 'link', actionId: target.id };
  const arriving = columnOf(item) !== 'actions' && columnOf(geometry) === 'actions';
  return arriving ? { kind: 'to_actions' } : MOVE;
}

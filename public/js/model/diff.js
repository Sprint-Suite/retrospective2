// Which items a state change touched. Board state is immutable, so a different
// reference means a change.
const EMPTY = { items: {}, holds: {}, edits: {}, drags: {}, team: [] };
const PER_ITEM = ['items', 'holds', 'edits', 'drags'];

const differs = (prev, next, id) => PER_ITEM.some((key) => prev[key][id] !== next[key][id]);

export function changedIds(prev, next) {
  const before = prev ?? EMPTY;
  const wasThere = new Set(Object.keys(before.items));
  const live = Object.keys(next.items);
  const teamChanged = prev !== null && before.team !== next.team;
  const kept = live.filter((id) => wasThere.has(id));
  return {
    added: live.filter((id) => !wasThere.has(id)),
    changed: kept.filter((id) => teamChanged || differs(before, next, id)),
    removed: [...wasThere].filter((id) => !(id in next.items)),
  };
}

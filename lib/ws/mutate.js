'use strict';

// Runs fn and bumps the board revision in one transaction; fn must be synchronous
// so that nothing it does can land outside the transaction.
function mutate(ctx, boardId, fn) {
  const { db } = ctx;
  return db.transaction(() => {
    const result = fn();
    if (typeof result?.then === 'function') {
      Promise.resolve(result).catch(() => {});
      throw new TypeError('mutate: fn must be synchronous');
    }
    const { revision } = db
      .prepare('UPDATE boards SET revision = revision + 1 WHERE id = ? RETURNING revision')
      .get(boardId);
    return { rev: revision, result };
  })();
}

module.exports = { mutate };

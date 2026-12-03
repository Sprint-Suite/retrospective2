'use strict';

// Fixed-window counter per key. A full table refuses new keys; it never evicts.
function createRateLimiter({ limit, windowMs, maxKeys = 10000, now = Date.now }) {
  const entries = new Map();

  function live(key) {
    const entry = entries.get(key);
    return entry && entry.resetAt > now() ? entry : undefined;
  }

  function hit(key) {
    let entry = live(key);
    if (!entry) {
      entries.delete(key);
      if (entries.size >= maxKeys) return false;
      entry = { count: 0, resetAt: now() + windowMs };
      entries.set(key, entry);
    }
    entry.count += 1;
    return entry.count <= limit;
  }

  function prune() {
    for (const key of [...entries.keys()]) {
      if (!live(key)) entries.delete(key);
    }
  }

  return { hit, prune, size: () => entries.size };
}

module.exports = { createRateLimiter };

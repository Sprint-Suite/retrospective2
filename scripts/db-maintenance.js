'use strict';

const { openDb } = require('../lib/db');
const { resolveDbPath } = require('../lib/config');
const { sweepExpired } = require('../lib/boards');

const COUNTER_NAMES = ['boards_created', 'notes_created', 'exports'];
const COUNTER_DAYS = 30;
const DAY_MS = 86_400_000;

function counters(db, now) {
  const since = new Date(now - (COUNTER_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  const byDay = new Map();
  const rows = db.prepare('SELECT day, name, value FROM counters WHERE day >= ?').all(since);
  for (const { day, name, value } of rows) {
    byDay.set(day, { ...byDay.get(day), [name]: value });
  }
  return [...byDay.keys()]
    .sort()
    .reverse()
    .map((day) => {
      const cells = COUNTER_NAMES.map((name) => `${name}=${byDay.get(day)[name] ?? 0}`);
      return `${day} ${cells.join(' ')}`;
    })
    .join('\n');
}

const COMMANDS = {
  counters,
  migrate: () => 'migrated',
  sweep: (db, now) => `swept ${sweepExpired(db, now).length} boards`,
  vacuum: (db) => {
    db.exec('VACUUM');
    db.pragma('wal_checkpoint(TRUNCATE)');
    return 'vacuumed';
  },
};

function main(argv, env, now = Date.now()) {
  const run = COMMANDS[argv[0]];
  if (!run) {
    console.error(`unknown command "${argv[0] ?? ''}"; use migrate, sweep, vacuum or counters`);
    return 1;
  }
  const db = openDb(resolveDbPath(env), { requireCheckpoint: false });
  try {
    const out = run(db, now);
    if (out) console.log(out);
  } finally {
    db.close();
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2), process.env);

module.exports = { main, dbPath: resolveDbPath };

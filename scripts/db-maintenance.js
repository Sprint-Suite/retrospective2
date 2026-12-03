'use strict';

const { openDb } = require('../lib/db');
const { resolveDbPath } = require('../lib/config');
const { sweepExpired } = require('../lib/boards');

const COMMANDS = {
  migrate: () => 'migrated',
  sweep: (db) => `swept ${sweepExpired(db, Date.now()).length} boards`,
  vacuum: (db) => {
    db.exec('VACUUM');
    db.pragma('wal_checkpoint(TRUNCATE)');
    return 'vacuumed';
  },
};

function main(argv, env) {
  const run = COMMANDS[argv[0]];
  if (!run) {
    console.error(`unknown command "${argv[0] ?? ''}"; use migrate, sweep or vacuum`);
    return 1;
  }
  const db = openDb(resolveDbPath(env));
  try {
    console.log(run(db));
  } finally {
    db.close();
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2), process.env);

module.exports = { main, dbPath: resolveDbPath };

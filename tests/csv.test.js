'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { neutralise, toCsv, exportFilename } = require('../lib/csv');
const malicious = require('./fixtures/malicious-strings');

for (const value of malicious) {
  test(`neutralise prefixes ${JSON.stringify(value)}`, () => {
    assert.equal(neutralise(value), `'${value}`);
  });
}

test('neutralise leaves ordinary text alone', () => {
  for (const value of ['Keep - it', '1-2', '']) assert.equal(neutralise(value), value);
});

test('toCsv writes a BOM, CRLF and quotes only where needed', () => {
  assert.equal(
    toCsv([['a,b', 'say "hi"', 'x\ny', 'plain']]),
    '﻿"a,b","say ""hi""","x\ny",plain\r\n',
  );
});

test('a neutralised value holding a comma is quoted after the apostrophe', () => {
  assert.equal(toCsv([[neutralise('=1,2')]]), '\uFEFF"\'=1,2"\r\n');
});

test('exportFilename slugs the board name and picks the suffix', () => {
  const now = Date.UTC(2026, 11, 4);
  assert.equal(
    exportFilename('Sprint 42 / Retro!', now, 'activity_csv'),
    'sprint-42-retro-2026-12-04-activity.csv',
  );
  assert.equal(exportFilename('Sprint 42 / Retro!', now, 'csv'), 'sprint-42-retro-2026-12-04.csv');
  assert.equal(exportFilename('!!!', now, 'json'), 'retro-2026-12-04.json');
  assert.equal(exportFilename('a'.repeat(60), now, 'json'), `${'a'.repeat(40)}-2026-12-04.json`);
});

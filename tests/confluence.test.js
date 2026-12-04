'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let mod;
test.before(async () => {
  mod = await import('../public/js/model/confluence.js');
});

const NASTY = `<img src=x onerror=alert(1)> "&'`;
const LONG = 'Standups ran long every single day this sprint, mostly on blockers';

const item = (fields) => ({
  kind: 'note',
  column: 'Keep Doing',
  text: 'Note',
  author: 'Ann',
  owner: null,
  links: [],
  createdAt: '2026-12-01T09:00:00.000Z',
  ...fields,
});

const BOARD = {
  name: 'Sprint 42',
  createdAt: '2026-12-01T08:00:00.000Z',
  expiresAt: '2027-01-01T08:00:00.000Z',
  exportedAt: '2026-12-04T10:30:00.000Z',
};

function sample(text = 'Pairing') {
  return {
    board: { ...BOARD },
    team: [
      { name: 'Ann', colour: '#123456', facilitator: true },
      { name: 'Ben', colour: '#654321', facilitator: false },
    ],
    items: [
      item({ ref: '#1', text: LONG }),
      item({ ref: '#2', column: 'Stop Doing', text, author: 'Ben' }),
      item({ ref: '#3', column: 'Start Doing', text: 'Demos' }),
      item({
        kind: 'action',
        ref: 'A1',
        column: 'Actions',
        text: 'Timebox standup',
        owner: 'Ben',
        links: [
          { ref: '#1', deleted: false },
          { ref: '#14', deleted: true },
        ],
      }),
    ],
    activity: [],
  };
}

function nastyExport() {
  const exp = sample(NASTY);
  exp.board.name = NASTY;
  exp.team = [{ name: NASTY, colour: '#123456', facilitator: true }];
  exp.items = exp.items.map((it) => ({ ...it, text: NASTY, author: NASTY, owner: NASTY }));
  return exp;
}

const tables = (html) => html.match(/<table>[\s\S]*?<\/table>/g) ?? [];
const headers = (table) => [...table.matchAll(/<th>(.*?)<\/th>/g)].map((m) => m[1]);

test('escapeHtml escapes the five markup characters', () => {
  assert.equal(
    mod.escapeHtml(`<a href="x">&'</a>`),
    '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;',
  );
  assert.equal(mod.escapeHtml(null), '');
});

test('the heading carries the board name and the export date', () => {
  const html = mod.confluenceHtml(sample());
  assert.match(html, /<h1>Sprint 42 – 2026-12-04<\/h1>/);
});

test('attendees are listed, the facilitator marked', () => {
  const html = mod.confluenceHtml(sample());
  assert.match(html, /<ul><li>Ann \(facilitator\)<\/li><li>Ben<\/li><\/ul>/);
});

test('one table per column with #, Text, Author, then an actions table', () => {
  const html = mod.confluenceHtml(sample());
  const found = tables(html);
  assert.equal(found.length, 4);
  for (const [i, column] of ['Keep Doing', 'Stop Doing', 'Start Doing'].entries()) {
    assert.ok(html.indexOf(`<h2>${column}</h2>`) < html.indexOf(found[i]));
    assert.deepEqual(headers(found[i]), ['#', 'Text', 'Author']);
  }
  assert.match(found[1], /<td>#2<\/td><td>Pairing<\/td><td>Ben<\/td>/);
  assert.deepEqual(headers(found[3]), ['A#', 'Text', 'Owner', 'Source notes']);
  assert.match(found[3], /<td>A1<\/td><td>Timebox standup<\/td><td>Ben<\/td>/);
});

test('a live link quotes the first 40 characters of its note; a deleted one does not', () => {
  const html = mod.confluenceHtml(sample());
  const quoted = `#1 &quot;${LONG.slice(0, 40)}…&quot;`;
  assert.ok(html.includes(`<td>${quoted}; #14 (deleted)</td>`), html);
});

test('a short note is quoted whole, without an ellipsis', () => {
  const exp = sample();
  exp.items[3].links = [{ ref: '#3', deleted: false }];
  assert.ok(mod.confluenceHtml(exp).includes('<td>#3 &quot;Demos&quot;</td>'));
});

test('a link to a note missing from the export renders as deleted', () => {
  const exp = sample();
  exp.items[3].links = [{ ref: '#99', deleted: false }];
  assert.ok(mod.confluenceHtml(exp).includes('<td>#99 (deleted)</td>'));
});

test('every user field is escaped; no markup survives', () => {
  const html = mod.confluenceHtml(nastyExport());
  assert.ok(!html.includes('<img'));
  for (const escaped of ['&lt;img', '&amp;', '&quot;', '&#39;']) assert.ok(html.includes(escaped));
  assert.equal(html.split('&lt;img src=x onerror=alert(1)&gt; &quot;&amp;&#39;').length - 1, 11);
});

test('the plain-text flavour reads as headed lists', () => {
  const text = mod.confluenceText(sample());
  assert.match(text, /^Sprint 42 – 2026-12-04\n/);
  assert.match(text, /Attendees: Ann \(facilitator\), Ben\n/);
  assert.match(text, /\nStop Doing\n#2 Pairing \(Ben\)\n/);
  assert.match(
    text,
    /\nActions\nA1 Timebox standup \(owner: Ben\) \[#1 ".+…"; #14 \(deleted\)\]\n/,
  );
});

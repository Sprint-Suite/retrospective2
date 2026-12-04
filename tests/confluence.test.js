'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../lib/db');
const boards = require('../lib/boards');
const items = require('../lib/items');
const links = require('../lib/links');
const { GEOMETRY } = require('../lib/geometry');
const { buildExport } = require('../lib/exportData');

let mod;
test.before(async () => {
  mod = await import('../public/js/model/confluence.js');
});

const NASTY = `<img src=x onerror=alert(1)> "&'`;
const LONG = 'Standups ran long every single day this sprint, mostly on blockers';

const NOW = Date.parse('2026-12-04T10:30:00.000Z');
const geometryIn = (column) => ({ x: column * 400, y: 0, ...GEOMETRY.standard });

// A real board run through the server's buildExport: a note in each of the four
// columns, a deleted note, and one action linked to the first and deleted notes.
function sample(text = 'Pairing') {
  const db = openDb(':memory:');
  const { id: boardId } = boards.createBoard(db, {
    name: 'Sprint 42',
    teamHash: 'T',
    facilitatorHash: 'F',
    now: NOW,
  });
  const join = (name, isFacilitator) =>
    boards.addParticipant(db, { boardId, tokenHash: name, name, isFacilitator, now: NOW });
  const ann = join('Ann', true);
  const ben = join('Ben', false);
  const make = (kind, column, body, author = ann) => {
    const geometry = geometryIn(column);
    const made = items.createItem(db, { boardId, kind, authorId: author.id, geometry, now: NOW });
    items.setText(db, made, body);
    return made;
  };
  const first = make('note', 0, LONG);
  make('note', 1, text, ben);
  make('note', 2, 'Demos');
  make('note', 3, 'Parked idea');
  const gone = make('note', 0, 'Gone');
  const action = make('action', 3, 'Timebox standup');
  items.setOwner(db, action, 'Ben');
  links.addLink(db, action, first, NOW);
  links.addLink(db, action, gone, NOW);
  items.softDelete(db, gone, NOW);
  return buildExport(db, boardId, NOW);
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

const ACTION = 4;

test('every note appears under its column heading, the action in the actions table', () => {
  const exp = sample();
  const html = mod.confluenceHtml(exp);
  const found = tables(html);
  const titles = ['Keep Doing', 'Stop Doing', 'Start Doing', 'Notes in Actions'];
  assert.equal(found.length, 5);
  for (const [i, title] of titles.entries()) {
    assert.ok(html.indexOf(`<h2>${title}</h2>`) < html.indexOf(found[i]));
    assert.deepEqual(headers(found[i]), ['#', 'Text', 'Author']);
  }
  assert.match(found[0], /<td>#1<\/td><td>Standups ran long/);
  assert.match(found[1], /<td>#2<\/td><td>Pairing<\/td><td>Ben<\/td>/);
  assert.match(found[2], /<td>#3<\/td><td>Demos<\/td><td>Ann<\/td>/);
  assert.match(found[3], /<td>#4<\/td><td>Parked idea<\/td><td>Ann<\/td>/);
  assert.ok(html.indexOf('<h2>Notes in Actions</h2>') < html.indexOf('<h2>Actions</h2>'));
  assert.deepEqual(headers(found[4]), ['A#', 'Text', 'Owner', 'Source notes']);
  assert.match(found[4], /<td>A1<\/td><td>Timebox standup<\/td><td>Ben<\/td>/);

  const text = mod.confluenceText(exp);
  assert.match(text, /\nKeep Doing\n#1 Standups ran long.* \(Ann\)\n/);
  assert.match(text, /\nStop Doing\n#2 Pairing \(Ben\)\n/);
  assert.match(text, /\nStart Doing\n#3 Demos \(Ann\)\n/);
  assert.match(text, /\nNotes in Actions\n#4 Parked idea \(Ann\)\n\nActions\nA1 Timebox standup/);
});

test('without notes in the Actions column there is no Notes in Actions section', () => {
  const exp = sample();
  exp.items = exp.items.filter((i) => i.ref !== '#4');
  assert.ok(!mod.confluenceHtml(exp).includes('Notes in Actions'));
  assert.ok(!mod.confluenceText(exp).includes('Notes in Actions'));
});

test('a live link quotes the first 40 characters of its note; a deleted one does not', () => {
  const html = mod.confluenceHtml(sample());
  const quoted = `#1 &quot;${LONG.slice(0, 40)}…&quot;`;
  assert.ok(html.includes(`<td>${quoted}; #5 (deleted)</td>`), html);
});

test('a short note is quoted whole, without an ellipsis', () => {
  const exp = sample();
  exp.items[ACTION].links = [{ ref: '#3', deleted: false }];
  assert.ok(mod.confluenceHtml(exp).includes('<td>#3 &quot;Demos&quot;</td>'));
});

test('a link to a note missing from the export renders as deleted', () => {
  const exp = sample();
  exp.items[ACTION].links = [{ ref: '#99', deleted: false }];
  assert.ok(mod.confluenceHtml(exp).includes('<td>#99 (deleted)</td>'));
});

test('every user field is escaped; no markup survives', () => {
  const html = mod.confluenceHtml(nastyExport());
  assert.ok(!html.includes('<img'));
  for (const escaped of ['&lt;img', '&amp;', '&quot;', '&#39;']) assert.ok(html.includes(escaped));
  assert.equal(html.split('&lt;img src=x onerror=alert(1)&gt; &quot;&amp;&#39;').length - 1, 13);
});

test('the plain-text flavour reads as headed lists', () => {
  const text = mod.confluenceText(sample());
  assert.match(text, /^Sprint 42 – 2026-12-04\n/);
  assert.match(text, /Attendees: Ann \(facilitator\), Ben\n/);
  assert.match(text, /\nActions\nA1 Timebox standup \(owner: Ben\) \[#1 ".+…"; #5 \(deleted\)\]\n/);
});

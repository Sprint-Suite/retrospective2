'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let a;
test.before(async () => {
  a = await import('../public/js/model/actions.js');
});

const SIXTY = 'abcdefghij'.repeat(6);
const note = (id, number, text) => ({ id, kind: 'note', number, text, links: [] });
const action = (id, links, owner = '') => ({ id, kind: 'action', number: 1, owner, links });
const stateOf = (...items) => ({ items: Object.fromEntries(items.map((i) => [i.id, i])) });
// a1 links n1 (live), a2 links n2 (not on the board), a3 links nothing.
const linkedBoard = () =>
  stateOf(
    note('n1', 1, ''),
    action('a1', [{ noteId: 'n1', number: 1 }]),
    action('a2', [{ noteId: 'n2', number: 2 }]),
    action('a3', []),
  );
const threeLinked = () => ({
  state: stateOf(note('n1', 1, 'one'), note('n2', 2, 'two'), note('n3', 3, 'three')),
  links: [1, 2, 3].map((n) => ({ noteId: `n${n}`, number: n })),
});

test('a link line quotes the first 40 characters of a long note', () => {
  const state = stateOf(note('n1', 14, SIXTY));
  const lines = a.linkLines(state, action('a', [{ noteId: 'n1', number: 14 }]));
  assert.deepEqual(lines, [
    { noteId: 'n1', live: true, text: `↳ from #14 "${SIXTY.slice(0, 40)}…"` },
  ]);
});

test('a short note is quoted whole, with its line breaks folded', () => {
  const state = stateOf(note('n1', 3, 'Ship\n it '));
  const [line] = a.linkLines(state, action('a', [{ noteId: 'n1', number: 3 }]));
  assert.equal(line.text, '↳ from #3 "Ship it"');
});

test('a link to a note that is no longer live says deleted', () => {
  const [line] = a.linkLines(stateOf(), action('a', [{ noteId: 'n9', number: 9 }]));
  assert.deepEqual(line, { noteId: 'n9', live: false, text: '↳ from #9 (deleted)' });
});

test('three links show two lines, then +1 more', () => {
  const { state, links } = threeLinked();
  const lines = a.linkLines(state, action('a', links));
  assert.deepEqual(
    lines.map((line) => line.text),
    ['↳ from #1 "one"', '↳ from #2 "two"', '+1 more'],
  );
  assert.equal(lines[2].noteId, null);
});

test('a smaller line budget folds the rest into +N more', () => {
  const { state, links } = threeLinked();
  assert.deepEqual(
    a.linkLines(state, action('a', links), 1).map((line) => line.text),
    ['↳ from #1 "one"', '+2 more'],
  );
});

test('ownerLine names the owner, or is null when there is none', () => {
  assert.equal(a.ownerLine(action('a', [], 'Alex')), 'Owner: Alex');
  assert.equal(a.ownerLine(action('a', [])), null);
});

test('linkedActions lists the actions linking any of the notes', () => {
  const state = linkedBoard();
  assert.deepEqual(a.linkedActions(state, ['n1', 'n2']), ['a1', 'a2']);
  assert.deepEqual(a.linkedActions(state, ['n7']), []);
});

test('kindAt makes an action for a centre in the Actions column', () => {
  assert.equal(a.kindAt({ x: 1210, y: 100, w: 180, h: 130 }), 'action');
  assert.equal(a.kindAt({ x: 1100, y: 100, w: 180, h: 130 }), 'note');
});

test('withLinkedActions adds the actions whose source notes changed, once each', () => {
  const state = linkedBoard();
  const ids = { added: [], changed: ['n1', 'a1'], removed: ['n2'] };
  assert.deepEqual(a.withLinkedActions(state, ids), {
    added: [],
    changed: ['n1', 'a1', 'a2'],
    removed: ['n2'],
  });
});

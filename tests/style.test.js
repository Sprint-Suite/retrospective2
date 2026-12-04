'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let s;
let motion;
test.before(async () => {
  s = await import('../public/js/model/style.js');
  motion = await import('../public/js/model/motion.js');
});

const state = (extra = {}) => ({
  me: 'me',
  team: [
    { id: 'me', name: 'Me', colour: '#ffd166' },
    { id: 'ann', name: 'Ann', colour: '#8fc1ef' },
  ],
  edits: {},
  ...extra,
});
const note = (text = '') => ({ id: 'n1', kind: 'note', number: 3, text });

test('fontFor scales by the smaller of the width and height ratios', () => {
  assert.equal(s.fontFor({ w: 180, h: 130 }), 18);
  assert.equal(s.fontFor({ w: 360, h: 130 }), 18);
  assert.equal(s.fontFor({ w: 360, h: 260 }), 36);
});

test('textBox insets ten units on every side', () => {
  assert.deepEqual(s.textBox({ x: 5, y: 7, w: 180, h: 130 }), {
    x: 15,
    y: 17,
    width: 160,
    height: 110,
  });
});

test('shade mixes toward black', () => {
  assert.equal(s.shade('#ffffff', 0.35), '#a6a6a6');
  assert.equal(s.shade('#102030', 0), '#102030');
});

test('refOf is #n for notes and An for actions', () => {
  assert.equal(s.refOf({ kind: 'note', number: 4 }), '#4');
  assert.equal(s.refOf({ kind: 'action', number: 2 }), 'A2');
});

test('labelFor shows who is writing on an empty note, and saved text once present', () => {
  const item = note();
  assert.deepEqual(s.labelFor(state({ edits: { n1: 'ann' } }), item), {
    text: 'Ann is writing…',
    writing: true,
  });
  assert.deepEqual(s.labelFor(state({ edits: { n1: 'ann' } }), note('Hello')), {
    text: 'Hello',
    writing: false,
  });
  assert.deepEqual(s.labelFor(state({ edits: { n1: 'me' } }), item), { text: '', writing: false });
});

test('duration is 0.001 under reduced motion and unchanged otherwise', () => {
  const media = (matches) => () => ({ matches });
  assert.equal(motion.duration(0.2, media(true)), 0.001);
  assert.equal(motion.duration(0.2, media(false)), 0.2);
  assert.equal(motion.reducedMotion(media(true)), true);
});

test('smoothing is 0 under reduced motion and unchanged otherwise', () => {
  const media = (matches) => () => ({ matches });
  assert.equal(motion.smoothing(60, media(true)), 0);
  assert.equal(motion.smoothing(60, media(false)), 60);
});

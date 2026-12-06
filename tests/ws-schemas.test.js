'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sessionMessageSchema } = require('../schemas/ws');

const ID = 'A'.repeat(22);
const CREATE = { type: 'create', kind: 'note', x: 10, y: 20, w: 180, h: 130 };
const ok = (m) => sessionMessageSchema.safeParse(m).success;

test('a standard create is accepted', () => {
  assert.equal(ok(CREATE), true);
  assert.equal(ok({ ...CREATE, kind: 'action', x: 1420, y: 23870 }), true);
});

test('create text is 1 to 500 characters and unknown fields are rejected', () => {
  assert.equal(ok({ ...CREATE, text: 'hello' }), true);
  assert.equal(ok({ ...CREATE, text: 'x'.repeat(500) }), true);
  assert.equal(ok({ ...CREATE, text: '' }), false);
  assert.equal(ok({ ...CREATE, text: 'x'.repeat(501) }), false);
  assert.equal(ok({ ...CREATE, extra: 1 }), false);
});

test('geometry outside the board or the size bounds is rejected', () => {
  assert.equal(ok({ ...CREATE, x: -1 }), false);
  assert.equal(ok({ ...CREATE, x: 1500, w: 180 }), false);
  assert.equal(ok({ ...CREATE, w: 89 }), false);
  assert.equal(ok({ ...CREATE, h: 391 }), false);
  assert.equal(ok({ ...CREATE, y: 24000 - 129 }), false);
  assert.equal(ok({ ...CREATE, x: '10' }), false);
  assert.equal(ok({ ...CREATE, kind: 'sticker' }), false);
});

test('drag and release carry checked geometry', () => {
  const geo = { itemId: ID, x: 0, y: 0, w: 540, h: 390 };
  assert.equal(ok({ type: 'drag', ...geo }), true);
  assert.equal(ok({ type: 'release', ...geo }), true);
  assert.equal(ok({ type: 'drag', ...geo, w: 541 }), false);
});

test('text over 500 characters is rejected and whitespace is kept', () => {
  const save = { type: 'edit_save', itemId: ID, version: 0 };
  assert.equal(ok({ ...save, text: 'x'.repeat(501) }), false);
  const parsed = sessionMessageSchema.parse({ ...save, text: '  hi  ' });
  assert.equal(parsed.text, '  hi  ');
  assert.equal(ok({ ...save, version: -1, text: '' }), false);
  assert.equal(ok({ ...save, version: 1.5, text: '' }), false);
});

test('an extra key, a 21-char itemId and an unknown type are rejected', () => {
  assert.equal(ok({ ...CREATE, colour: 'red' }), false);
  assert.equal(ok({ type: 'hold', itemId: 'A'.repeat(21) }), false);
  assert.equal(ok({ type: 'hold', itemId: `${'A'.repeat(21)}!` }), false);
  assert.equal(ok({ type: 'hello', itemId: ID }), false);
});

test('every item message accepts its itemId', () => {
  for (const type of ['hold', 'edit_start', 'edit_renew', 'edit_end', 'delete', 'restore']) {
    assert.equal(ok({ type, itemId: ID }), true, type);
  }
});

test('ref is optional, at most 16 characters of [A-Za-z0-9_-]', () => {
  assert.equal(ok({ type: 'hold', itemId: ID, ref: 'a-Z_9'.padEnd(16, 'x') }), true);
  assert.equal(ok({ type: 'hold', itemId: ID, ref: 'x'.repeat(17) }), false);
  assert.equal(ok({ type: 'hold', itemId: ID, ref: 'a b' }), false);
  assert.equal(ok({ type: 'hold', itemId: ID, ref: '' }), false);
  assert.equal(ok({ ...CREATE, ref: 'r1' }), true);
});

test('export takes one of three formats', () => {
  for (const format of ['csv', 'activity_csv', 'json']) {
    assert.equal(ok({ type: 'export', ref: 'e1', format }), true, format);
  }
  assert.equal(ok({ type: 'export', format: 'xlsx' }), false);
  assert.equal(ok({ type: 'export' }), false);
  assert.equal(ok({ type: 'export', format: 'csv', boardId: ID }), false);
});

test('delete_board needs a confirmName of 1 to 60 characters', () => {
  assert.equal(ok({ type: 'delete_board', confirmName: 'Retro' }), true);
  assert.equal(ok({ type: 'delete_board', confirmName: 'x'.repeat(60) }), true);
  assert.equal(ok({ type: 'delete_board', confirmName: '' }), false);
  assert.equal(ok({ type: 'delete_board', confirmName: 'x'.repeat(61) }), false);
  assert.equal(ok({ type: 'delete_board' }), false);
});

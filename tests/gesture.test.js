'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ME = 'me';
const ITEM = {
  id: 'i1',
  kind: 'note',
  number: 1,
  authorId: ME,
  text: '',
  x: 10,
  y: 20,
  w: 180,
  h: 130,
  version: 0,
  deleted: false,
};

let mod;
test.before(async () => {
  mod = await import('../public/js/model/gesture.js');
});

const held = { type: 'held', itemId: 'i1', by: ME, ref: 'g1' };
const point = { x: 50, y: 50 };

function begin() {
  return mod.startGesture(ITEM, 'g1', point);
}

test('pointer-down sends hold and moves nothing until held arrives', () => {
  const { gesture, send } = begin();
  assert.deepEqual(send, [{ type: 'hold', itemId: 'i1', ref: 'g1' }]);
  const moved = mod.moveGesture(gesture, { x: 300, y: 50 }, ITEM, 1000);
  assert.deepEqual(moved.send, []);
  assert.equal(moved.gesture.preview, null);
});

for (const cancelled of [false, true]) {
  test(`held after ${cancelled ? 'pointercancel' : 'pointer-up'} releases at persisted geometry`, () => {
    const ended = mod.endGesture(begin().gesture, ITEM, cancelled);
    assert.deepEqual(ended.send, []);
    const late = mod.gestureEvent(ended.gesture, held, ITEM);
    assert.equal(late.gesture, null);
    assert.deepEqual(late.send, [
      { type: 'release', itemId: 'i1', ref: 'g1', x: 10, y: 20, w: 180, h: 130 },
    ]);
  });
}

test('once held, moves send throttled clamped drags and pointer-up releases there', () => {
  const active = mod.gestureEvent(begin().gesture, held, ITEM).gesture;
  const first = mod.moveGesture(active, { x: 2000, y: 100 }, ITEM, 1000);
  assert.deepEqual(first.send, [{ type: 'drag', itemId: 'i1', x: 1420, y: 70, w: 180, h: 130 }]);
  const soon = mod.moveGesture(first.gesture, { x: 500, y: 100 }, ITEM, 1020);
  assert.deepEqual(soon.send, []);
  assert.equal(soon.gesture.preview.x, 460);
  const up = mod.endGesture(soon.gesture, ITEM, false);
  assert.deepEqual(up.send, [
    { type: 'release', itemId: 'i1', ref: 'g1', x: 460, y: 70, w: 180, h: 130 },
  ]);
  const done = mod.gestureEvent(up.gesture, { type: 'released', itemId: 'i1' }, ITEM);
  assert.equal(done.gesture, null);
});

test('pointercancel while held releases at the persisted geometry', () => {
  const active = mod.gestureEvent(begin().gesture, held, ITEM).gesture;
  const moved = mod.moveGesture(active, { x: 500, y: 100 }, ITEM, 1000).gesture;
  const cancel = mod.endGesture(moved, ITEM, true);
  assert.deepEqual(cancel.send[0], {
    type: 'release',
    itemId: 'i1',
    ref: 'g1',
    x: 10,
    y: 20,
    w: 180,
    h: 130,
  });
});

test('a held refusal, or our hold released before pointer-up, snaps the note back', () => {
  const refused = { type: 'refused', code: 'held', itemId: 'i1', ref: 'g1' };
  assert.equal(mod.gestureEvent(begin().gesture, refused, ITEM).gesture, null);
  const active = mod.gestureEvent(begin().gesture, held, ITEM).gesture;
  const lapsed = { type: 'released', itemId: 'i1', by: ME };
  assert.equal(mod.gestureEvent(active, lapsed, ITEM).gesture, null);
});

test('events about other items, or a pending gesture, leave the gesture alone', () => {
  const { gesture } = begin();
  const other = mod.gestureEvent(gesture, { ...held, itemId: 'i2' }, ITEM);
  assert.equal(other.gesture, gesture);
  assert.equal(mod.gestureEvent(null, held, ITEM).gesture, null);
  const unrelated = mod.gestureEvent(gesture, { type: 'released', itemId: 'i1' }, ITEM);
  assert.equal(unrelated.gesture, gesture);
});

test('a note deleted mid-gesture ends it without sending', () => {
  const active = mod.gestureEvent(begin().gesture, held, ITEM).gesture;
  const out = mod.gestureEvent(active, { type: 'item_deleted', itemId: 'i1' }, undefined);
  assert.deepEqual([out.gesture, out.send], [null, []]);
  assert.deepEqual(mod.endGesture(active, undefined, false), { gesture: null, send: [] });
});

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
  y: 80,
  w: 180,
  h: 130,
  version: 0,
  deleted: false,
};
const AT = { x: 10, y: 80, w: 180, h: 130 };

let mod;
test.before(async () => {
  mod = await import('../public/js/model/gesture.js');
});

const held = { type: 'held', itemId: 'i1', by: ME, ref: 'g1' };
const to = (x, y) => ({ ...AT, x, y });

function begin(kind = 'move') {
  return mod.startGesture(ITEM, 'g1', kind);
}

function active(kind = 'move') {
  return mod.gestureEvent(begin(kind).gesture, held, ITEM).gesture;
}

test('pointer-down sends hold; a pending preview follows updates and sends nothing', () => {
  const { gesture, send } = begin();
  assert.deepEqual(send, [{ type: 'hold', itemId: 'i1', ref: 'g1' }]);
  assert.equal(gesture.kind, 'move');
  const moved = mod.updateGesture(gesture, to(300, 100), 1000);
  assert.deepEqual(moved.send, []);
  assert.deepEqual(moved.gesture.preview, to(300, 100));
});

test('held while pending sends exactly one drag carrying the latest preview', () => {
  const first = mod.updateGesture(begin().gesture, to(200, 100), 1000).gesture;
  const latest = mod.updateGesture(first, to(250, 120), 1010).gesture;
  const out = mod.gestureEvent(latest, held, ITEM);
  assert.equal(out.gesture.phase, 'active');
  assert.equal(out.settle, false);
  assert.deepEqual(out.send, [{ type: 'drag', itemId: 'i1', ...to(250, 120) }]);
});

test('held with no movement yet drags at the persisted geometry', () => {
  const out = mod.gestureEvent(begin().gesture, held, ITEM);
  assert.deepEqual(out.send, [{ type: 'drag', itemId: 'i1', ...AT }]);
});

for (const cancelled of [false, true]) {
  test(`held after ${cancelled ? 'pointercancel' : 'pointer-up'} releases at persisted geometry`, () => {
    const moved = mod.updateGesture(begin().gesture, to(300, 100), 1000).gesture;
    const ended = mod.endGesture(moved, ITEM, cancelled);
    assert.deepEqual(ended.send, []);
    assert.equal(ended.gesture.phase, 'abandoned');
    assert.equal(ended.settle, true);
    const late = mod.gestureEvent(ended.gesture, held, ITEM);
    assert.equal(late.gesture, null);
    assert.deepEqual(late.send, [{ type: 'release', itemId: 'i1', ref: 'g1', ...AT }]);
  });
}

test('once held, updates send throttled clamped drags and pointer-up releases there', () => {
  const first = mod.updateGesture(active(), to(2000, 100), 1000);
  assert.deepEqual(first.send, [{ type: 'drag', itemId: 'i1', ...to(1420, 100) }]);
  const soon = mod.updateGesture(first.gesture, to(460, 100), 1020);
  assert.deepEqual(soon.send, []);
  assert.equal(soon.gesture.preview.x, 460);
  const later = mod.updateGesture(soon.gesture, to(470, 100), 1050);
  assert.equal(later.send.length, 1);
  const up = mod.endGesture(later.gesture, ITEM, false);
  assert.equal(up.settle, false);
  assert.deepEqual(up.send, [{ type: 'release', itemId: 'i1', ref: 'g1', ...to(470, 100) }]);
  const done = mod.gestureEvent(up.gesture, { type: 'released', itemId: 'i1' }, ITEM);
  assert.deepEqual([done.gesture, done.settle], [null, false]);
});

test('a preview against the left edge and over the header band lands below the header', () => {
  const out = mod.updateGesture(begin().gesture, to(-50, 5), 1000);
  assert.deepEqual(out.gesture.preview, to(0, 56));
});

test('a resize preview below the minimum width clamps to 90', () => {
  const out = mod.updateGesture(active('resize'), { ...AT, w: 60 }, 1000);
  assert.equal(out.gesture.preview.w, 90);
  assert.equal(out.send[0].w, 90);
});

test('heartbeat re-sends the preview only after 3000 ms without a drag', () => {
  const sent = mod.updateGesture(active(), to(300, 100), 1000).gesture;
  assert.deepEqual(mod.heartbeat(sent, 3999).send, []);
  const beat = mod.heartbeat(sent, 4000);
  assert.deepEqual(beat.send, [{ type: 'drag', itemId: 'i1', ...to(300, 100) }]);
  assert.deepEqual(mod.heartbeat(beat.gesture, 4100).send, []);
});

test('heartbeat sends nothing unless the gesture is active', () => {
  assert.deepEqual(mod.heartbeat(begin().gesture, 10_000).send, []);
  assert.deepEqual(mod.heartbeat(null, 10_000).send, []);
});

test('pointercancel while held releases at the persisted geometry', () => {
  const moved = mod.updateGesture(active(), to(500, 100), 1000).gesture;
  const cancel = mod.endGesture(moved, ITEM, true);
  assert.equal(cancel.settle, true);
  assert.deepEqual(cancel.send, [{ type: 'release', itemId: 'i1', ref: 'g1', ...AT }]);
});

test('a refused hold settles the note back', () => {
  const refused = { type: 'refused', code: 'held', itemId: 'i1', ref: 'g1' };
  const out = mod.gestureEvent(begin().gesture, refused, ITEM);
  assert.deepEqual([out.gesture, out.settle, out.send], [null, true, []]);
});

test('our hold released before pointer-up settles the note back', () => {
  const lapsed = { type: 'released', itemId: 'i1', by: ME };
  const out = mod.gestureEvent(active(), lapsed, ITEM);
  assert.deepEqual([out.gesture, out.settle], [null, true]);
});

test('events about other items, or a pending gesture, leave the gesture alone', () => {
  const { gesture } = begin();
  const other = mod.gestureEvent(gesture, { ...held, itemId: 'i2' }, ITEM);
  assert.equal(other.gesture, gesture);
  assert.equal(other.settle, false);
  assert.equal(mod.gestureEvent(null, held, ITEM).gesture, null);
  const unrelated = mod.gestureEvent(gesture, { type: 'released', itemId: 'i1' }, ITEM);
  assert.equal(unrelated.gesture, gesture);
  const someoneElse = mod.gestureEvent(gesture, { ...held, ref: undefined, by: 'x' }, ITEM);
  assert.equal(someoneElse.gesture, gesture);
});

test('a note deleted mid-gesture ends it without sending and settles', () => {
  const gesture = active();
  const out = mod.gestureEvent(gesture, { type: 'item_deleted', itemId: 'i1' }, undefined);
  assert.deepEqual([out.gesture, out.send, out.settle], [null, [], true]);
  assert.deepEqual(mod.endGesture(gesture, undefined, false), {
    gesture: null,
    send: [],
    settle: true,
  });
});

test('pointer-up after the release was sent changes nothing', () => {
  const releasing = mod.endGesture(active(), ITEM, false).gesture;
  assert.deepEqual(mod.endGesture(releasing, ITEM, false).send, []);
  assert.deepEqual(mod.updateGesture(releasing, to(300, 100), 9000).send, []);
});

test('a dropped connection ends the gesture and settles', () => {
  assert.deepEqual(mod.gestureDisconnected(active()), { gesture: null, settle: true });
  assert.deepEqual(mod.gestureDisconnected(null), { gesture: null, settle: false });
});

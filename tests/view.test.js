'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let v;
test.before(async () => {
  v = await import('../public/js/model/view.js');
});

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const viewAt = (width, extra = {}) => ({ fit: v.fitScale(width), zoom: 1, x: 0, y: 0, ...extra });

test('fitScale is width over 1600, floored so a standard note stays 12 px', () => {
  assert.equal(v.fitScale(1600), 1);
  assert.equal(v.fitScale(800), 12 / 18);
  assert.equal(v.fitScale(3200), 2);
});

test('zoomAbout keeps the board point under the cursor', () => {
  const viewport = { width: 1000, height: 700 };
  const start = viewAt(1000, { x: 120, y: 300 });
  const point = { x: 400, y: 250 };
  const before = v.toBoard(start, point);
  const next = v.zoomAbout(start, 2, point, { viewport, boardHeight: 6000 });
  const after = v.toBoard(next, point);
  near(after.x, before.x);
  near(after.y, before.y);
  assert.equal(next.zoom, 2);
});

test('zoomAbout clamps zoom to 0.5 and 3', () => {
  const limits = { viewport: { width: 1000, height: 700 }, boardHeight: 1200 };
  assert.equal(v.zoomAbout(viewAt(1000), 9, { x: 0, y: 0 }, limits).zoom, 3);
  assert.equal(v.zoomAbout(viewAt(1000), 0.1, { x: 0, y: 0 }, limits).zoom, 0.5);
});

test('clampView keeps offsets within the content', () => {
  const viewport = { width: 1000, height: 700 };
  const low = v.clampView(viewAt(1000, { x: -50, y: -9 }), viewport, 1200);
  assert.deepEqual([low.x, low.y], [0, 0]);
  const high = v.clampView(viewAt(1000, { x: 99999, y: 99999 }), viewport, 1200);
  const s = v.scaleOf(high);
  near(high.x, Math.max(0, 1600 * s - 1000));
  near(high.y, Math.max(0, 1200 * s - 700));
  const small = v.clampView(viewAt(1000, { zoom: 0.5, x: 40, y: 40 }), viewport, 1200);
  assert.deepEqual([small.x, small.y], [0, 0]);
});

test('focusColumn fills the width with the column and 120 units either side', () => {
  const viewport = { width: 1600, height: 800 };
  const next = v.focusColumn(viewAt(1600), 2, viewport, 1200);
  near(v.toScreen(next, { x: 800 - 120, y: 0 }).x, 0);
  near(v.toScreen(next, { x: 1200 + 120, y: 0 }).x, 1600);
});

test('focusColumn and fitWidth keep the board y at the top of the viewport', () => {
  const viewport = { width: 1600, height: 800 };
  const start = viewAt(1600, { y: 400 });
  const focused = v.focusColumn(start, 1, viewport, 3000);
  near(v.toBoard(focused, { x: 0, y: 0 }).y, 400);
  const fitted = v.fitWidth(focused, viewport, 3000);
  assert.deepEqual([fitted.zoom, fitted.x], [1, 0]);
  near(v.toBoard(fitted, { x: 0, y: 0 }).y, 400);
});

test('boardHeight is the lowest item bottom plus 300, between 1200 and 24000', () => {
  assert.equal(v.boardHeight([]), 1200);
  assert.equal(v.boardHeight([{ y: 1870, h: 130 }]), 2300);
  assert.equal(v.boardHeight([{ y: 23770, h: 130 }]), 24000);
});

test('clampToBoard keeps a note inside the board and below the header', () => {
  assert.deepEqual(v.clampToBoard({ x: -5, y: 10, w: 180, h: 130 }), {
    x: 0,
    y: 56,
    w: 180,
    h: 130,
  });
});

test('toScreen inverts toBoard, and easeOutCubic runs 0 to 1', () => {
  const view = viewAt(1000, { zoom: 1.5, x: 30, y: 70 });
  const back = v.toScreen(view, v.toBoard(view, { x: 12, y: 34 }));
  near(back.x, 12);
  near(back.y, 34);
  assert.deepEqual([v.easeOutCubic(0), v.easeOutCubic(1)], [0, 1]);
  assert.ok(v.easeOutCubic(0.5) > 0.5);
});

test('overlayBox places the text box and its inset from the note in container px, and scale 2 doubles every field', () => {
  const geometry = { x: 100, y: 200, w: 180, h: 130 };
  const one = v.overlayBox({ fit: 1, zoom: 1, x: 0, y: 0 }, geometry);
  assert.deepEqual(one, { left: 110, top: 210, width: 160, height: 110, inset: 10, fontSize: 18 });
  const two = v.overlayBox({ fit: 1, zoom: 2, x: 0, y: 0 }, geometry);
  for (const key of Object.keys(one)) assert.equal(two[key], one[key] * 2);
  const scrolled = v.overlayBox({ fit: 1, zoom: 1, x: 30, y: 40 }, geometry);
  assert.deepEqual([scrolled.left, scrolled.top], [80, 170]);
});

test('revealRect pans down just enough to show a rect below the viewport, with a margin', () => {
  const view = viewAt(1600, { y: 0 });
  const size = { width: 1600, height: 700 };
  const next = v.revealRect(view, { x: 100, y: 1000, w: 180, h: 130 }, size, 4000);
  assert.equal(next.zoom, 1);
  assert.equal(next.x, 0);
  assert.equal(next.y, 1000 + 130 + 40 - 700);
});

test('revealRect leaves a rect already in view where it is, and pans up to one above', () => {
  const view = viewAt(1600, { y: 500 });
  const size = { width: 1600, height: 700 };
  assert.deepEqual(v.revealRect(view, { x: 100, y: 700, w: 180, h: 130 }, size, 4000), view);
  assert.equal(v.revealRect(view, { x: 100, y: 300, w: 180, h: 130 }, size, 4000).y, 260);
});

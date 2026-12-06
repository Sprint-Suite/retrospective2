const { test, expect } = require('@playwright/test');
const { createBoard } = require('./helpers/boards');
const { joinByLink } = require('./helpers/wsClient');

const probe = (page, name, ref) =>
  page.evaluate(([fn, r]) => window.retroBoard[fn](r), [name, ref]);
const view = (page) => page.evaluate(() => window.retroBoard.view());

// Playwright's touchscreen can only tap, so a finger drag is dispatched as a finger
// produces it: a pointer event and a touch event at every step.
function fireFinger(page, kind, at) {
  return page.evaluate(
    ([phase, point]) => {
      const target = document.elementFromPoint(point.x, point.y) ?? document.body;
      const live = phase !== 'up';
      const init = { bubbles: true, cancelable: true, composed: true };
      const coords = { clientX: point.x, clientY: point.y };
      const pointer = { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0 };
      const buttons = live ? 1 : 0;
      target.dispatchEvent(
        new PointerEvent(`pointer${phase}`, { ...init, ...coords, ...pointer, buttons }),
      );
      // Safari has no Touch constructor, so the touch list rides on a plain event.
      const touch = { identifier: 7, target, ...coords };
      const names = { down: 'touchstart', move: 'touchmove', up: 'touchend' };
      const event = new Event(names[phase], init);
      const list = live ? [touch] : [];
      Object.assign(event, { touches: list, targetTouches: list, changedTouches: [touch] });
      target.dispatchEvent(event);
      return new Promise((resolve) => requestAnimationFrame(resolve));
    },
    [kind, at],
  );
}

async function fingerDrag(page, from, to, steps = 12) {
  await fireFinger(page, 'down', from);
  for (let step = 1; step <= steps; step += 1) {
    const x = from.x + ((to.x - from.x) * step) / steps;
    const y = from.y + ((to.y - from.y) * step) / steps;
    await fireFinger(page, 'move', { x, y });
  }
  await fireFinger(page, 'up', to);
}

async function openBoard(page) {
  const links = await createBoard(page, { boardName: 'Touch', yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
  return links;
}

// Waits out the arrival animation: the note's painted box stops changing.
async function settled(page, ref) {
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await probe(page, 'rect', ref));
      const stable = now === last && now !== 'null';
      last = now;
      return stable;
    })
    .toBe(true);
}

async function boardWithNote(page, geometry) {
  const links = await openBoard(page);
  const cat = await joinByLink(links.teamLink, 'Cat');
  const item = await cat.create({ w: 180, h: 130, ...geometry });
  await cat.save(item.id, item.version, 'Touch me');
  await settled(page, '#1');
  return cat;
}

async function centreOf(page, ref) {
  const box = await probe(page, 'rect', ref);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const boardToPage = async (page, x, y) => {
  const box = await page.locator('#board-stage').boundingBox();
  const { scale } = await view(page);
  return { x: box.x + x * scale, y: box.y + y * scale };
};

test('tap Note, then tap the board, opens a draft that saves where tapped', async ({ page }) => {
  await openBoard(page);
  const tool = page.getByRole('button', { name: 'Add note', exact: true });
  await tool.tap();
  await expect(tool).toHaveAttribute('aria-pressed', 'true');
  const at = await boardToPage(page, 500, 300);
  await page.touchscreen.tap(at.x, at.y);
  await expect(page.locator('.cv-editor textarea')).toBeFocused();
  await page.keyboard.type('tapped');
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => probe(page, 'column', '#1')).toBe('stop');
});

test('a finger drag moves a note into another column', async ({ page }) => {
  const cat = await boardWithNote(page, { x: 40, y: 100 });
  expect(await probe(page, 'column', '#1')).toBe('keep');
  const from = await centreOf(page, '#1');
  const to = await boardToPage(page, 600, 300);
  await fingerDrag(page, from, to);
  await expect.poll(() => probe(page, 'column', '#1')).toBe('stop');
  await expect.poll(() => probe(page, 'holder', '#1')).toBeNull();
  cat.close();
});

test('a finger drag on a corner resizes the note', async ({ page }) => {
  const cat = await boardWithNote(page, { x: 40, y: 100 });
  const centre = await centreOf(page, '#1');
  await page.touchscreen.tap(centre.x, centre.y);
  await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
  const before = await probe(page, 'rect', '#1');
  const grip = { x: before.x + before.width, y: before.y + before.height };
  await fingerDrag(page, grip, { x: grip.x + before.width, y: grip.y + before.height });
  await expect
    .poll(async () => (await probe(page, 'rect', '#1')).width / before.width)
    .toBeGreaterThan(1.8);
  cat.close();
});

test('a finger drag on empty board pans it', async ({ page }) => {
  await openBoard(page);
  await page.getByRole('button', { name: 'Zoom in' }).tap();
  await page.getByRole('button', { name: 'Zoom in' }).tap();
  const before = await view(page);
  const box = await page.locator('#board-stage').boundingBox();
  const from = { x: box.x + 300, y: box.y + 300 };
  await fingerDrag(page, from, { x: from.x - 120, y: from.y - 80 });
  const after = await view(page);
  expect(after.x).toBeGreaterThan(before.x);
  expect(after.y).toBeGreaterThan(before.y);
});

test('a double tap on a note opens its editor', async ({ page }) => {
  const cat = await boardWithNote(page, { x: 40, y: 100 });
  const centre = await centreOf(page, '#1');
  await page.touchscreen.tap(centre.x, centre.y);
  await page.touchscreen.tap(centre.x, centre.y);
  await expect(page.locator('.cv-editor textarea')).toBeFocused();
  cat.close();
});

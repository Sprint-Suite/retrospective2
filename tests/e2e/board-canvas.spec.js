const { test, expect } = require('@playwright/test');
const { createBoard, joinWithName, teamMember } = require('./helpers/boards');
const { joinByLink } = require('./helpers/wsClient');

const view = (page) => page.evaluate(() => window.retroBoard.view());

async function openBoard(page, boardName) {
  await createBoard(page, { boardName, yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
}

test('the canvas shows the four column titles', async ({ page }) => {
  await openBoard(page, 'Canvas titles');
  expect(await page.evaluate(() => window.retroBoard.columns())).toEqual([
    'Keep Doing',
    'Stop Doing',
    'Start Doing',
    'Actions',
  ]);
  await expect(page.getByText("can't yet be used with a keyboard or screen reader")).toBeVisible();
});

test('Ctrl+= zooms in and Ctrl+0 returns to 100%, and the zoom level follows', async ({ page }) => {
  await openBoard(page, 'Canvas zoom');
  await page.keyboard.press('Control+=');
  expect((await view(page)).zoom).toBeCloseTo(1.2, 5);
  await expect(page.getByLabel('Zoom level')).toHaveText('120%');
  await page.keyboard.press('Control+0');
  await expect.poll(async () => (await view(page)).zoom).toBe(1);
  await expect(page.getByLabel('Zoom level')).toHaveText('100%');
});

test('Esc returns to fit width after zooming', async ({ page }) => {
  await openBoard(page, 'Canvas escape');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  expect((await view(page)).zoom).toBeGreaterThan(1.4);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await view(page)).zoom).toBe(1);
  expect((await view(page)).x).toBe(0);
});

test('the Focus control on a header fills the width with that column', async ({ page }) => {
  await openBoard(page, 'Canvas focus');
  const box = await page.locator('#board-stage').boundingBox();
  const { scale } = await view(page);
  await page.mouse.click(box.x + (400 - 16 - 16) * scale, box.y + 28 * scale);
  await expect.poll(async () => (await view(page)).zoom).toBeGreaterThan(2);
});

test('a standard note stays at least 12 px on a 1366 by 768 screen', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openBoard(page, 'Canvas small');
  expect((await view(page)).scale * 18).toBeGreaterThanOrEqual(12);
});

test('dragging empty board pans it', async ({ page }) => {
  await openBoard(page, 'Canvas pan');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const before = await view(page);
  const box = await page.locator('#board-stage').boundingBox();
  const at = { x: box.x + 300, y: box.y + 300 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 120, at.y - 80, { steps: 4 });
  await page.mouse.up();
  const after = await view(page);
  expect(after.x).toBeGreaterThan(before.x);
  expect(after.y).toBeGreaterThan(before.y);
});

test('a message arriving mid-animation does not stop the view reaching its target', async ({
  page,
  browser,
}) => {
  const links = await createBoard(page, { boardName: 'Canvas animation', yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:00:10Z'));
  await page.keyboard.press('Control+0');
  await page.clock.runFor(100);

  const context = await browser.newContext();
  const guest = await context.newPage();
  await joinWithName(guest, links.teamLink, 'Alex');
  await expect(teamMember(page, 'Alex')).toBeVisible();

  await page.clock.runFor(500);
  expect(await view(page)).toMatchObject({ zoom: 1, x: 0 });
  await context.close();
});

test('a note another participant is writing shows who, then the saved text', async ({ page }) => {
  const links = await createBoard(page, { boardName: 'Canvas notes', yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);

  const cat = await joinByLink(links.teamLink, 'Cat');
  const item = await cat.create({ x: 40, y: 100, w: 180, h: 130 });
  const ref = `#${item.number}`;
  await expect
    .poll(() => page.evaluate((r) => window.retroBoard.label(r), ref))
    .toBe('Cat is writing…');

  await cat.save(item.id, item.version, 'Ship it');
  await expect.poll(() => page.evaluate((r) => window.retroBoard.label(r), ref)).toBe('Ship it');
  const box = await page.evaluate((r) => window.retroBoard.rect(r), ref);
  expect(box.width).toBeGreaterThan(0);
  cat.close();
});

// Browser A (page) drags while browser B (guest) watches; Cat seeds the notes over a socket.
const opened = [];
const cats = new WeakMap();
const catOf = (page) => cats.get(page);
test.afterEach(async () => {
  for (const close of opened.splice(0)) await close();
});

const probe = (page, name, ref) =>
  page.evaluate(([fn, r]) => window.retroBoard[fn](r), [name, ref]);

async function watchedBoard(page, browser, boardName, notes) {
  const links = await createBoard(page, { boardName, yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
  const cat = await joinByLink(links.teamLink, 'Cat');
  opened.push(() => cat.close());
  cats.set(page, cat);
  for (const geometry of notes) {
    const item = await cat.create({ w: 180, h: 130, ...geometry });
    await cat.endEdit(item.id);
  }
  const context = await browser.newContext();
  opened.push(() => context.close());
  const guest = await context.newPage();
  await joinWithName(guest, links.teamLink, 'Bea');
  const last = `#${notes.length}`;
  for (const p of [page, guest]) await p.waitForFunction((r) => window.retroBoard?.rect(r), last);
  return guest;
}

async function centreOf(page, ref) {
  const box = await probe(page, 'rect', ref);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function toClient(page, point) {
  const box = await page.locator('#board-stage').boundingBox();
  const { scale, x, y } = await view(page);
  return { x: box.x + point.x * scale - x, y: box.y + point.y * scale - y };
}

async function columnOf(page, ref) {
  const box = await page.locator('#board-stage').boundingBox();
  const { scale, x } = await view(page);
  const centre = await centreOf(page, ref);
  return Math.floor((centre.x - box.x + x) / scale / 400);
}

async function pickUp(page, ref, by = { x: 30, y: 20 }) {
  const from = await centreOf(page, ref);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 5 });
}

test('a note dragged from Keep into Stop lands in Stop for the other browser', async ({
  page,
  browser,
}) => {
  const guest = await watchedBoard(page, browser, 'Drag across', [{ x: 40, y: 100 }]);
  expect(await columnOf(guest, '#1')).toBe(0);
  await pickUp(page, '#1');
  const target = await toClient(page, { x: 600, y: 300 });
  await page.mouse.move(target.x, target.y, { steps: 10 });
  await expect.poll(() => probe(guest, 'holder', '#1')).not.toBeNull();
  expect(await probe(guest, 'holder', '#1')).toBe(await probe(page, 'holder', '#1'));
  await page.mouse.up();
  await expect.poll(() => columnOf(guest, '#1')).toBe(1);
  await expect.poll(() => probe(guest, 'holder', '#1')).toBeNull();
});

async function resizeNote(page, ref, anchor, delta) {
  const box = await probe(page, 'rect', ref);
  const centre = await centreOf(page, ref);
  await page.mouse.click(centre.x, centre.y);
  const grip = { x: box.x + box.width * anchor.x, y: box.y + box.height * anchor.y };
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + delta.x, grip.y + delta.y, { steps: 10 });
  await page.mouse.up();
}

test('a corner resize doubles the note and its font; a width-only resize keeps the font', async ({
  page,
  browser,
}) => {
  const notes = [
    { x: 40, y: 100 },
    { x: 40, y: 500 },
  ];
  const guest = await watchedBoard(page, browser, 'Resize', notes);
  const before = await probe(guest, 'rect', '#1');
  const font = await probe(guest, 'font', '#1');
  await resizeNote(page, '#1', { x: 1, y: 1 }, { x: before.width, y: before.height });
  await expect
    .poll(async () => (await probe(guest, 'rect', '#1')).width / before.width)
    .toBeCloseTo(2, 1);
  const after = await probe(guest, 'rect', '#1');
  expect(Math.abs(after.width / before.width - 2)).toBeLessThan(0.05);
  expect(Math.abs(after.height / before.height - 2)).toBeLessThan(0.05);
  expect(Math.abs((await probe(guest, 'font', '#1')) / font - 2)).toBeLessThan(0.05);

  const second = await probe(guest, 'rect', '#2');
  await resizeNote(page, '#2', { x: 1, y: 0.5 }, { x: second.width, y: 0 });
  await expect
    .poll(async () => (await probe(guest, 'rect', '#2')).width / second.width)
    .toBeCloseTo(2, 1);
  expect(await probe(guest, 'font', '#2')).toBeCloseTo(font, 5);
});

test('a note held still for 12 s mid-drag keeps its hold', async ({ page, browser }) => {
  test.setTimeout(60_000);
  const guest = await watchedBoard(page, browser, 'Hold still', [{ x: 40, y: 100 }]);
  await pickUp(page, '#1');
  await expect.poll(() => probe(guest, 'holder', '#1')).not.toBeNull();
  const holder = await probe(page, 'holder', '#1');
  await page.waitForTimeout(12_000);
  expect(await probe(guest, 'holder', '#1')).toBe(holder);
  await page.mouse.up();
  await expect.poll(() => probe(guest, 'holder', '#1')).toBeNull();
});

test('releasing the mouse outside the page ends the drag and the hold', async ({
  page,
  browser,
}) => {
  const guest = await watchedBoard(page, browser, 'Release outside', [{ x: 40, y: 100 }]);
  await pickUp(page, '#1');
  await expect.poll(() => probe(guest, 'holder', '#1')).not.toBeNull();
  await page.mouse.move(-20, -20, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => probe(guest, 'holder', '#1'), { timeout: 3000 }).toBeNull();
});

// Focus loss mid-drag: the drag ends as a cancel, well inside the 10 s hold lease.
const focusLosses = {
  'the window losing focus': () => window.dispatchEvent(new Event('blur')),
  'the tab being hidden': () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  },
};
for (const [cause, lose] of Object.entries(focusLosses)) {
  test(`${cause} mid-drag releases the hold at the persisted place`, async ({ page, browser }) => {
    const guest = await watchedBoard(page, browser, 'Focus lost', [{ x: 40, y: 100 }]);
    await pickUp(page, '#1');
    const target = await toClient(page, { x: 600, y: 300 });
    await page.mouse.move(target.x, target.y, { steps: 10 });
    await expect.poll(() => probe(guest, 'holder', '#1')).not.toBeNull();
    await page.evaluate(lose);
    await expect.poll(() => probe(guest, 'holder', '#1'), { timeout: 3000 }).toBeNull();
    await expect.poll(() => columnOf(page, '#1')).toBe(0);
    expect(await columnOf(guest, '#1')).toBe(0);
  });
}

test('deleting a note mid-drag ends the drag without page errors', async ({ page, browser }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const guest = await watchedBoard(page, browser, 'Delete mid-drag', [{ x: 40, y: 100 }]);
  await pickUp(page, '#1');
  await expect.poll(() => probe(guest, 'holder', '#1')).not.toBeNull();
  const cat = catOf(page);
  const id = cat.seen.find((m) => m.type === 'item_created').item.id;
  await cat.request({ type: 'delete', itemId: id }, 'item_deleted');
  await expect.poll(() => probe(page, 'rect', '#1')).toBeNull();
  const at = await toClient(page, { x: 700, y: 400 });
  await page.mouse.move(at.x, at.y, { steps: 10 });
  await page.mouse.up();
  expect(errors).toEqual([]);
});

test('under reduced motion a remote drag jumps straight to each update', async ({
  page,
  browser,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await watchedBoard(page, browser, 'Reduced drag', [{ x: 40, y: 100 }]);
  const before = await probe(page, 'rect', '#1');
  const cat = catOf(page);
  const id = cat.seen.find((m) => m.type === 'item_created').item.id;
  await cat.hold(id);
  cat.drag(id, { x: 640, y: 100, w: 180, h: 130 });
  const moved = await page.waitForFunction(
    (x) => {
      const box = window.retroBoard.rect('#1');
      return box.x !== x && box;
    },
    before.x,
    { polling: 'raf' },
  );
  const { scale } = await view(page);
  expect((await moved.jsonValue()).x - before.x).toBeCloseTo(600 * scale, 5);
});

async function armNoteTool(page) {
  const tool = page.getByRole('button', { name: 'Add note' });
  await expect(tool).toBeEnabled();
  await tool.click();
  await expect(tool).toHaveAttribute('aria-pressed', 'true');
  return tool;
}

const boardToPage = async (page, x, y) => {
  const box = await page.locator('#board-stage').boundingBox();
  const { scale } = await view(page);
  return { x: box.x + x * scale, y: box.y + y * scale };
};

test('the Note tool places a new #1 in Start Doing and opens its editor', async ({ page }) => {
  await openBoard(page, 'Canvas note tool');
  const tool = await armNoteTool(page);
  const at = await boardToPage(page, 900, 300);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('.cv-editor textarea')).toBeFocused();
  await expect(tool).toHaveAttribute('aria-pressed', 'false');
  const rect = await page.evaluate(() => window.retroBoard.rect('#1'));
  expect(rect).not.toBeNull();
  await page.keyboard.type('hello');
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => page.evaluate(() => window.retroBoard.label('#1'))).toBe('hello');
  expect(await page.evaluate(() => window.retroBoard.column('#1'))).toBe('start');
});

test('a click at the very top of the board lands below the header and keeps the socket', async ({
  page,
}) => {
  await openBoard(page, 'Canvas note top');
  await armNoteTool(page);
  const at = await boardToPage(page, 20, 2);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('.cv-editor textarea')).toBeFocused();
  const geometry = await page.evaluate(() => window.retroBoard.geometry('#1'));
  expect(geometry.y).toBeGreaterThanOrEqual(56);
  expect(geometry.x).toBeGreaterThanOrEqual(0);
  await page.keyboard.type('still here');
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => page.evaluate(() => window.retroBoard.label('#1'))).toBe('still here');
});

test('Esc disarms the Note tool without changing the view', async ({ page }) => {
  await openBoard(page, 'Canvas note esc');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const before = await view(page);
  const tool = await armNoteTool(page);
  await page.keyboard.press('Escape');
  await expect(tool).toHaveAttribute('aria-pressed', 'false');
  expect((await view(page)).zoom).toBe(before.zoom);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await view(page)).zoom).toBe(1);
});

test('with a dirty draft the Note button is disabled', async ({ page }) => {
  await openBoard(page, 'Canvas note dirty');
  await armNoteTool(page);
  const at = await boardToPage(page, 900, 300);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('.cv-editor textarea')).toBeFocused();
  await page.keyboard.type('draft');
  const tool = page.getByRole('button', { name: 'Add note' });
  await expect(tool).toBeDisabled();
  await expect(tool).toHaveAttribute('title', 'Finish your current note first');
});

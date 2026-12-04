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

test('Ctrl+= zooms in, Ctrl+0 returns to 100%, and the slider sets the zoom', async ({ page }) => {
  await openBoard(page, 'Canvas zoom');
  await page.keyboard.press('Control+=');
  expect((await view(page)).zoom).toBeCloseTo(1.2, 5);
  await page.keyboard.press('Control+0');
  await expect.poll(async () => (await view(page)).zoom).toBe(1);

  await page.getByLabel('Zoom', { exact: true }).fill('200');
  expect((await view(page)).zoom).toBe(2);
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

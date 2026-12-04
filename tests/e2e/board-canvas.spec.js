const { test, expect } = require('@playwright/test');
const { createBoard } = require('./helpers/boards');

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

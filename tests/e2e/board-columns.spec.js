const { test, expect } = require('@playwright/test');
const { createBoard } = require('./helpers/boards');
const { probe } = require('./helpers/canvas');

const editorArea = (page) => page.locator('.cv-editor textarea');
const noteTool = (page) => page.locator('#note-tool');
const strip = (page) => page.locator('#column-headers');
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function openBoard(page, boardName) {
  await createBoard(page, { boardName, yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
  await expect(noteTool(page)).toBeEnabled();
}

async function saveTyped(page, text) {
  await expect(editorArea(page)).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press('Control+Enter');
  await expect(editorArea(page)).toBeHidden();
}

const intersects = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const inside = (inner, outer) =>
  inner.x >= outer.x - 1 &&
  inner.y >= outer.y - 1 &&
  inner.x + inner.width <= outer.x + outer.width + 1 &&
  inner.y + inner.height <= outer.y + outer.height + 1;

const COLUMN_ADDS = [
  { name: 'Add note to Keep Doing', ref: '#1', column: 'keep' },
  { name: 'Add note to Stop Doing', ref: '#2', column: 'stop' },
  { name: 'Add note to Start Doing', ref: '#3', column: 'start' },
  { name: 'Add action to Actions', ref: 'A1', column: 'actions' },
];

test('each column header add saves its item into that column, in view', async ({ page }) => {
  await openBoard(page, 'Column adds');
  expect(await probe(page, 'columns')).toEqual([
    'Keep Doing',
    'Stop Doing',
    'Start Doing',
    'Actions',
  ]);
  for (const add of COLUMN_ADDS) {
    await button(page, add.name).click();
    await saveTyped(page, add.column);
    await expect.poll(() => probe(page, 'column', add.ref)).toBe(add.column);
    const stage = await page.locator('#board-stage').boundingBox();
    expect(inside(await probe(page, 'rect', add.ref), stage)).toBe(true);
    await expect(button(page, add.name)).toBeFocused();
  }
  await expect(page.locator('.cv-colhead button').first()).toHaveText('+ Add note');
  await expect(button(page, 'Add action to Actions')).toHaveText('+ Add action');
});

test('keyboard only: Add note, then Stop Doing from the menu, saves into Stop Doing', async ({
  page,
}) => {
  await openBoard(page, 'Column keyboard');
  await noteTool(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Keep Doing' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Stop Doing' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Add to…' })).toBeHidden();
  await expect(noteTool(page)).toHaveAttribute('aria-pressed', 'false');
  await saveTyped(page, 'by keys');
  await expect.poll(() => probe(page, 'column', '#1')).toBe('stop');
  expect(await probe(page, 'label', '#1')).toBe('by keys');
  await expect(noteTool(page)).toBeFocused();
});

test('a pointer click arms the Note tool without opening the Add to menu', async ({ page }) => {
  await openBoard(page, 'Column menu pointer');
  await noteTool(page).click();
  await expect(noteTool(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('menu', { name: 'Add to…' })).toBeHidden();
  await expect(noteTool(page)).toHaveAttribute('aria-expanded', 'false');

  await noteTool(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Add to…' })).toBeVisible();
  await expect(noteTool(page)).toHaveAttribute('aria-pressed', 'true');
});

test('a click outside the Add to menu closes it; Enter on Add note reopens it', async ({
  page,
}) => {
  await openBoard(page, 'Column menu reopen');
  await noteTool(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Add to…' })).toBeVisible();
  await page.locator('.sh-boardfoot').click({ position: { x: 5, y: 5 } });
  await expect(page.getByRole('menu', { name: 'Add to…' })).toBeHidden();
  await noteTool(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Add to…' })).toBeVisible();
  await page.keyboard.press('Enter');
  await saveTyped(page, 'reopened');
  await expect.poll(() => probe(page, 'column', '#1')).toBe('keep');
});

test('Escape closes the Add to menu and disarms; a click closes both', async ({ page }) => {
  await openBoard(page, 'Column menu close');
  const level = page.getByLabel('Zoom level');
  await noteTool(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Add to…' })).toBeVisible();
  await expect(noteTool(page)).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Add to…' })).toBeHidden();
  await expect(noteTool(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(noteTool(page)).toBeFocused();
  await expect(level).toHaveText('100%');

  await page.keyboard.press('Space');
  await expect(page.getByRole('menu', { name: 'Add to…' })).toBeVisible();
  await noteTool(page).click();
  await expect(page.getByRole('menu', { name: 'Add to…' })).toBeHidden();
  await expect(noteTool(page)).toHaveAttribute('aria-pressed', 'false');
});

test('Expand Actions focuses that column and its add still works', async ({ page }) => {
  // Wide enough that the whole board, Actions included, is on screen at fit width.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openBoard(page, 'Column expand');
  await button(page, 'Expand Actions').click();
  await expect.poll(async () => (await probe(page, 'view')).zoom).toBeGreaterThan(2);
  const add = button(page, 'Add action to Actions');
  await expect(add).toBeVisible();
  expect(intersects(await add.boundingBox(), await strip(page).boundingBox())).toBe(true);
  await add.click();
  await saveTyped(page, 'act');
  await expect.poll(() => probe(page, 'column', 'A1')).toBe('actions');
});

const CRAMPED = {
  'at zoom min': { width: 1280, height: 720, zoomOuts: 4 },
  'at 800 by 600': { width: 800, height: 600, zoomOuts: 0 },
  'at zoom min and 800 by 600': { width: 800, height: 600, zoomOuts: 4 },
};

for (const [label, setup] of Object.entries(CRAMPED)) {
  test(`${label} the header controls fit and the draft sits below the strip`, async ({ page }) => {
    await page.setViewportSize({ width: setup.width, height: setup.height });
    await openBoard(page, `Column cramped ${label}`);
    for (let i = 0; i < setup.zoomOuts; i++) await button(page, 'Zoom out').click();
    const heads = page.locator('.cv-colhead');
    for (let i = 0; i < 4; i++) {
      const [add, expand] = await heads.nth(i).getByRole('button').all();
      expect(intersects(await add.boundingBox(), await expand.boundingBox())).toBe(false);
    }
    await button(page, 'Add note to Start Doing').click();
    await expect(editorArea(page)).toBeFocused();
    const area = await editorArea(page).boundingBox();
    expect(intersects(area, await strip(page).boundingBox())).toBe(false);
    expect(inside(area, await page.locator('#board-stage').boundingBox())).toBe(true);
  });
}

test('the headers follow a horizontal pan', async ({ page }) => {
  await openBoard(page, 'Column pan');
  await button(page, 'Zoom in').click();
  await button(page, 'Zoom in').click();
  const box = await page.locator('#board-stage').boundingBox();
  const at = { x: box.x + 500, y: box.y + 300 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 150, at.y, { steps: 4 });
  await page.mouse.up();
  expect((await probe(page, 'view')).x).toBeGreaterThan(0);
  const head = await page.locator('.cv-colhead').first().boundingBox();
  // The canvas sits inside the stage's border, so column 0 starts at the canvas's left edge.
  const canvas = await page.locator('#board-stage canvas').first().boundingBox();
  const { scale, x } = await probe(page, 'view');
  expect(Math.abs(head.x - (canvas.x - x))).toBeLessThanOrEqual(1);
  expect(Math.abs(head.width - 400 * scale)).toBeLessThanOrEqual(1);
});

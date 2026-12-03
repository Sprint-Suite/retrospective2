const { test, expect } = require('@playwright/test');
const { createBoard, joinWithName } = require('./helpers/boards');

// Ann creates the board; Ben joins on the facilitator link so he may delete and restore.
async function twoPeople(page, browser, boardName) {
  const links = await createBoard(page, { boardName, yourName: 'Ann' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await expect(page.locator('.dbg-box')).toBeVisible();
  const context = await browser.newContext();
  const ben = await context.newPage();
  await joinWithName(ben, links.facilitatorLink, 'Ben');
  await expect(ben.locator('.dbg-box')).toBeVisible();
  return { ann: page, ben, close: () => context.close() };
}

// Clicks the box at a fraction of its width (0.1 lands in Keep, 0.9 in Actions).
async function place(page, buttonName, fraction) {
  await page.getByRole('button', { name: buttonName }).click();
  const box = await page.locator('.dbg-box').boundingBox();
  await page.locator('.dbg-box').click({ position: { x: box.width * fraction, y: 80 } });
  await expect(page.getByLabel('Note text')).toBeVisible();
}

async function write(page, text) {
  await page.getByLabel('Note text').fill(text);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByLabel('Note text')).toBeHidden();
}

const note = (page, text) => page.locator('.dbg-item', { hasText: text });

async function dragToFraction(page, item, fraction) {
  const from = await item.boundingBox();
  const box = await page.locator('.dbg-box').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await expect(page.locator('.dbg-item[data-gesture="active"]')).toHaveCount(1);
  await page.mouse.move(box.x + box.width * fraction, from.y + from.height / 2, { steps: 8 });
  await page.mouse.up();
}

test('two people create, see, drag, delete and restore a note', async ({ page, browser }) => {
  const { ann, ben, close } = await twoPeople(page, browser, 'Items test');

  await place(ann, 'Add note', 0.1);
  await expect(ben.locator('.dbg-item', { hasText: 'Ann is writing…' })).toBeVisible();
  await write(ann, 'Hello');
  await expect(note(ben, 'Hello')).toHaveAttribute('data-column', 'keep');

  await dragToFraction(ben, note(ben, 'Hello'), 0.35);
  await expect(note(ann, 'Hello')).toHaveAttribute('data-column', 'stop');
  await expect(note(ben, 'Hello')).toHaveAttribute('data-column', 'stop');

  await note(ann, 'Hello').click();
  await ann.getByRole('button', { name: 'Delete' }).click();
  await expect(note(ann, 'Hello')).toHaveCount(0);
  await expect(ben.locator('.dbg-activity li', { hasText: 'Ann deleted #1' })).toBeVisible();

  await ann.locator('.dbg-activity li', { hasText: 'Ann deleted #1' }).getByRole('button').click();
  await expect(note(ben, 'Hello')).toHaveAttribute('data-column', 'stop');
  await expect(note(ann, 'Hello')).toBeVisible();
  await close();
});

test('an action is numbered A1 and its text reaches the other person on save', async ({
  page,
  browser,
}) => {
  const { ann, ben, close } = await twoPeople(page, browser, 'Action test');
  await place(ann, 'Add action', 0.9);
  await expect(ann.locator('.dbg-item .dbg-ref')).toHaveText('A1');
  await expect(ben.locator('.dbg-item', { hasText: 'A1' })).toContainText('Ann is writing…');
  await write(ann, 'Fix the build');
  await expect(note(ben, 'Fix the build')).toHaveAttribute('data-column', 'actions');
  await expect(note(ben, 'Fix the build').locator('.dbg-ref')).toHaveText('A1');
  await close();
});

test('a stale save keeps the draft and says the note changed', async ({ page, browser }) => {
  const { ann, ben, close } = await twoPeople(page, browser, 'Stale test');
  await place(ann, 'Add note', 0.1);
  await write(ann, 'First');
  await ann.getByRole('button', { name: 'Edit' }).click();
  await expect(note(ben, 'First')).toHaveAttribute('data-editor', /.+/);

  // Deleting ends Ann's lease and restoring bumps the version past the one her editor holds.
  await note(ben, 'First').click();
  await ben.getByRole('button', { name: 'Delete' }).click();
  await ben.locator('.dbg-activity li', { hasText: 'Ben deleted #1' }).getByRole('button').click();
  await expect(note(ann, 'First')).toBeVisible();

  await ann.getByLabel('Note text').fill('My second thoughts');
  await ann.getByRole('button', { name: 'Save' }).click();
  await expect(ann.locator('.dbg-notice')).toHaveText('This note changed; copy your text');
  await expect(ann.getByLabel('Note text')).toHaveValue('My second thoughts');
  await expect(note(ben, 'First')).toBeVisible();
  await close();
});

const { test, expect } = require('@playwright/test');
const {
  closeContexts,
  confirmIn,
  joinAs,
  facilitatorBoard,
  menuItem,
} = require('./helpers/boards');
const { joinByLink } = require('./helpers/wsClient');

test.afterEach(closeContexts);

// The menu's visible children in order: item text, or '---' for a separator.
const menuOutline = (page) =>
  page
    .locator('#board-options-menu')
    .evaluate((menu) =>
      [...menu.children]
        .filter((child) => !child.hidden)
        .map((child) => (child.tagName === 'HR' ? '---' : child.textContent.trim())),
    );

test('Board options holds the export items, the link items and a separated Delete', async ({
  page,
  baseURL,
}) => {
  await facilitatorBoard(page, baseURL, 'Options order');
  await page.getByRole('button', { name: 'Board options' }).click();

  await expect(page.getByRole('menuitem', { name: 'Download CSV' })).toBeVisible();
  const outline = (await menuOutline(page)).filter((item) => item !== 'Copy facilitator link');
  expect(outline).toEqual([
    'Download CSV',
    'Download activity CSV',
    'Download JSON',
    'Copy for Confluence',
    '---',
    'Lock board',
    'Regenerate facilitator link',
    '---',
    'Delete board…',
  ]);
});

test('arrow keys move through Board options and Escape returns to the trigger', async ({
  page,
  baseURL,
}) => {
  await facilitatorBoard(page, baseURL, 'Options keys');
  const trigger = page.getByRole('button', { name: 'Board options' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Download CSV' })).toBeFocused();

  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: 'Delete board…' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(page.locator('#board-options-menu')).toBeHidden();
});

test('a member sees no Board options or Invite', async ({ page, browser, baseURL }) => {
  const links = await facilitatorBoard(page, baseURL, 'Options member');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  await expect(page.getByRole('button', { name: 'Board options' })).toBeVisible();
  await expect(ben.getByRole('button', { name: 'Board options' })).toBeHidden();
  await expect(ben.getByRole('button', { name: 'Invite' })).toBeHidden();
});

test('a facilitator demoted with Board options open loses the menu and focus stays visible', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Options demoted');
  const sam = await joinAs(browser, baseURL, links.facilitatorLink, 'Sam');
  await sam.getByRole('button', { name: 'Board options' }).click();
  await expect(sam.getByRole('menuitem', { name: 'Download CSV' })).toBeFocused();

  await (await menuItem(page, 'Regenerate facilitator link')).click();
  await confirmIn(page, 'Regenerate');

  await expect(sam.locator('#facilitator-actions')).toBeHidden();
  await expect(sam.locator('#board-options-menu')).toBeHidden();
  await expect(sam.locator('#board-title')).toBeFocused();
});

test('zoom level reads 100%, rises to 120% on Zoom in and returns to 100% on Fit to board', async ({
  page,
  baseURL,
}) => {
  await facilitatorBoard(page, baseURL, 'Zoom label');
  const level = page.getByLabel('Zoom level');
  await expect(level).toHaveText('100%');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(level).toHaveText('120%');
  await page.getByRole('button', { name: 'Fit to board' }).click();
  await expect(level).toHaveText('100%');
});

const across = async (locator) => {
  const { x, width } = await locator.boundingBox();
  return { x, width };
};

test('Start/Pause and Tidy/Undo tidy keep their position', async ({ page, baseURL }) => {
  const links = await facilitatorBoard(page, baseURL, 'Steady labels');
  const toggle = page.locator('#timer-toggle');
  const idle = await across(toggle);
  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.getByRole('button', { name: 'Pause timer' })).toBeVisible();
  expect(await across(toggle)).toEqual(idle);

  const cat = await joinByLink(links.teamLink, 'Cat');
  for (const spot of [
    { x: 30, y: 300 },
    { x: 230, y: 300 },
  ]) {
    const item = await cat.create({ ...spot, w: 180, h: 130 });
    await cat.endEdit(item.id);
  }
  await page.waitForFunction(() => window.retroBoard?.rect('#2'));
  const tidy = page.locator('#tidy-button');
  const before = await across(tidy);
  await page.getByRole('button', { name: 'Tidy board' }).click();
  await expect(page.getByRole('button', { name: 'Undo tidy' })).toBeVisible();
  expect(await across(tidy)).toEqual(before);
  cat.close();
});

test('toolbar order is Add note, timer, Tidy board, left to right', async ({ page, baseURL }) => {
  await facilitatorBoard(page, baseURL, 'Toolbar order');
  const xs = [];
  for (const control of [
    page.getByRole('button', { name: 'Add note' }),
    page.locator('#timer'),
    page.getByRole('button', { name: 'Tidy board' }),
  ]) {
    await expect(control).toBeVisible();
    xs.push((await control.boundingBox()).x);
  }
  expect(xs[0]).toBeLessThan(xs[1]);
  expect(xs[1]).toBeLessThan(xs[2]);
});

test('the only lp-btn-primary visible on the board view is Add note', async ({ page, baseURL }) => {
  await facilitatorBoard(page, baseURL, 'One primary');
  const primary = page.locator('.lp-btn-primary:visible');
  await expect(primary).toHaveCount(1);
  await expect(primary).toHaveAccessibleName('Add note');
  await expect(primary).toHaveText('+ Add note');
});

test('a member at 390 px reaches Add note, the clock and the bell, and no facilitator control', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Narrow member');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');
  await ben.setViewportSize({ width: 390, height: 844 });

  for (const control of [
    ben.getByRole('button', { name: 'Add note' }),
    ben.getByRole('timer'),
    ben.getByRole('button', { name: 'Mute the timer chime' }),
  ]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  for (const name of ['Start timer', 'Tidy board', 'Board options', 'Invite']) {
    await expect(ben.getByRole('button', { name })).toBeHidden();
  }
  expect(await ben.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

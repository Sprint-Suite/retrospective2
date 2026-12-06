const { test, expect } = require('@playwright/test');
const {
  closeContexts,
  confirmIn,
  joinAs,
  facilitatorBoard,
  menuItem,
} = require('./helpers/boards');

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

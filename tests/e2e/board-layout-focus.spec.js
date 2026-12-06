const { test, expect } = require('@playwright/test');
const {
  closeContexts,
  confirmIn,
  joinAs,
  facilitatorBoard,
  menuItem,
  teamMember,
} = require('./helpers/boards');
const { joinByLink } = require('./helpers/wsClient');

test.afterEach(closeContexts);

const teamOpen = (page) => page.getByRole('button', { name: /^Team · / });
const addNote = (page) => page.getByRole('button', { name: 'Add note', exact: true });
const boardOptions = (page) => page.getByRole('button', { name: 'Board options' });

async function drawerBoard(page, baseURL, boardName) {
  await page.setViewportSize({ width: 1024, height: 768 });
  const links = await facilitatorBoard(page, baseURL, boardName);
  await expect(addNote(page)).toBeEnabled();
  return links;
}

async function openDrawer(page) {
  await teamOpen(page).click();
  await expect(page.locator('#team-title')).toBeFocused();
}

test('at 1440 px Tab from the board header reaches Add note before the Team panel', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await facilitatorBoard(page, baseURL, 'Wide tab order');
  await expect(addNote(page)).toBeEnabled();
  await boardOptions(page).focus();
  await page.keyboard.press('Tab');
  await expect(addNote(page)).toBeFocused();
});

test('at 1024 px the open drawer leaves Team and Board options clickable', async ({
  page,
  baseURL,
}) => {
  await drawerBoard(page, baseURL, 'Drawer header');
  const panel = page.locator('#team-panel');
  await openDrawer(page);
  await boardOptions(page).click();
  await expect(page.getByRole('menuitem', { name: 'Download CSV' })).toBeVisible();
  await page.keyboard.press('Escape');

  await teamOpen(page).click();
  await expect(panel).toBeHidden();
});

test('Escape in the drawer or Board options leaves the zoom alone', async ({ page, baseURL }) => {
  await drawerBoard(page, baseURL, 'Escape zoom');
  const level = page.getByLabel('Zoom level');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(level).toHaveText('120%');

  await openDrawer(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#team-panel')).toBeHidden();
  await boardOptions(page).click();
  await page.keyboard.press('Escape');
  await expect(boardOptions(page)).toBeFocused();
  await expect(level).toHaveText('120%');
});

test('with Add note armed, Escape still closes the drawer and Board options', async ({
  page,
  baseURL,
}) => {
  await drawerBoard(page, baseURL, 'Armed escape');
  await addNote(page).click();
  await expect(addNote(page)).toHaveAttribute('aria-pressed', 'true');

  await openDrawer(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#team-panel')).toBeHidden();
  await expect(teamOpen(page)).toBeFocused();

  await boardOptions(page).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#board-options-menu')).toBeHidden();
  await expect(boardOptions(page)).toBeFocused();
});

test('a participant menu open in the drawer closes when the window goes wide', async ({
  page,
  baseURL,
}) => {
  const links = await drawerBoard(page, baseURL, 'Menu across');
  const ben = await joinByLink(links.teamLink, 'Ben');
  await openDrawer(page);
  const trigger = page.getByRole('button', { name: 'Actions for Ben' });
  await trigger.click();
  await expect(page.getByRole('menuitem', { name: 'Remove Ben' })).toBeFocused();

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('#team-panel')).toBeVisible();
  await expect(page.locator('#team-menu')).toBeHidden();
  await expect(trigger).toBeFocused();
  ben.close();
});

test('Tab from an open menu closes it and moves to the control after its trigger', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const links = await facilitatorBoard(page, baseURL, 'Tab out');
  const ben = await joinByLink(links.teamLink, 'Ben');
  await expect(addNote(page)).toBeEnabled();
  await boardOptions(page).click();
  await expect(page.getByRole('menuitem', { name: 'Download CSV' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#board-options-menu')).toBeHidden();
  await expect(addNote(page)).toBeFocused();

  await page.getByRole('button', { name: 'Actions for Ben' }).click();
  await expect(page.getByRole('menuitem', { name: 'Remove Ben' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#team-menu')).toBeHidden();
  await expect(page.locator('#activity-panel summary')).toBeFocused();
  ben.close();
});

test('a disconnect with Board options open disables it, closes the menu and keeps focus', async ({
  page,
  baseURL,
}) => {
  const route = { live: true, server: null };
  await page.routeWebSocket(/\/ws$/, (ws) => {
    if (route.live) route.server = ws.connectToServer();
  });
  await facilitatorBoard(page, baseURL, 'Options offline');
  await boardOptions(page).click();
  await expect(page.getByRole('menuitem', { name: 'Download CSV' })).toBeFocused();

  route.live = false;
  await route.server.close();
  await expect(boardOptions(page)).toBeDisabled();
  await expect(page.locator('#board-options-menu')).toBeHidden();
  await expect(page.locator('#board-title')).toBeFocused();
});

test('confirming Remove takes the person off Team and focus lands on the Team heading', async ({
  page,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Remove confirmed');
  const ben = await joinByLink(links.teamLink, 'Ben');
  await page.getByRole('button', { name: 'Actions for Ben' }).click();
  await page.getByRole('menuitem', { name: 'Remove Ben' }).click();
  await confirmIn(page, 'Remove');

  await expect(teamMember(page, 'Ben')).toHaveCount(0);
  await expect(page.locator('#team-title')).toBeFocused();
  ben.close();
});

test('a facilitator demoted with focus on Tidy board keeps focus on the board title', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Tidy demoted');
  const sam = await joinAs(browser, baseURL, links.facilitatorLink, 'Sam');
  await sam.getByRole('button', { name: 'Tidy board' }).focus();

  await (await menuItem(page, 'Regenerate facilitator link')).click();
  await confirmIn(page, 'Regenerate');

  await expect(sam.locator('#tidy-button')).toBeHidden();
  await expect(sam.locator('#board-title')).toBeFocused();
});

test('at 1440 px Escape in the Team panel disarms Add note and leaves the zoom alone', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await facilitatorBoard(page, baseURL, 'Wide armed escape');
  const level = page.getByLabel('Zoom level');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(level).toHaveText('120%');
  await addNote(page).click();

  await page.getByRole('button', { name: 'Hide team panel' }).focus();
  await page.keyboard.press('Escape');
  await expect(addNote(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(level).toHaveText('120%');
});

test('setting the timer with Enter returns focus to the time button', async ({ page, baseURL }) => {
  await facilitatorBoard(page, baseURL, 'Timer focus');
  await page.locator('#timer-edit').click();
  await page.getByLabel('Timer length, minutes and seconds').fill('3:00');
  await page.keyboard.press('Enter');
  await expect(page.locator('#timer-edit')).toBeFocused();
});

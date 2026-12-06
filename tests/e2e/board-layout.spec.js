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
    page.getByRole('button', { name: 'Add note', exact: true }),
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

test('a member at 390 px reaches Add note, the clock, the bell and Team, and no facilitator control', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Narrow member');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');
  await ben.setViewportSize({ width: 390, height: 844 });

  for (const control of [
    ben.getByRole('button', { name: 'Add note', exact: true }),
    ben.getByRole('timer'),
    ben.getByRole('button', { name: 'Mute the timer chime' }),
    ben.getByRole('button', { name: 'Team · 2 online' }),
  ]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  for (const name of ['Start timer', 'Tidy board', 'Board options', 'Invite']) {
    await expect(ben.getByRole('button', { name })).toBeHidden();
  }
  await ben.getByRole('button', { name: 'Team · 2 online' }).click();
  await expect(teamMember(ben, 'Ann')).toBeInViewport();
  await expect(ben.getByRole('button', { name: /^Actions for/ })).toHaveCount(0);
  expect(await ben.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

const teamOpen = (page) => page.getByRole('button', { name: /^Team · / });
const stageWidth = async (page) => (await page.locator('#board-stage').boundingBox()).width;

test('at 1440 px Hide team panel collapses the panel, the board widens, and Team brings it back', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await facilitatorBoard(page, baseURL, 'Collapse');
  const panel = page.locator('#team-panel');
  await expect(panel).toBeVisible();
  await expect(teamOpen(page)).toBeHidden();
  const narrow = await stageWidth(page);

  const hide = page.getByRole('button', { name: 'Hide team panel' });
  await expect(hide).toHaveAttribute('aria-expanded', 'true');
  await hide.click();
  await expect(panel).toBeHidden();
  await expect(teamOpen(page)).toBeFocused();
  await expect(teamOpen(page)).toHaveText('Team · 1 online');
  await expect(teamOpen(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => stageWidth(page)).toBeGreaterThan(narrow + 200);

  await teamOpen(page).click();
  await expect(panel).toBeVisible();
  await expect(page.locator('#team-title')).toBeFocused();
  await expect(teamOpen(page)).toBeHidden();
});

test('at 1024 px the Team drawer opens from Team, Escape closes it and focus returns to Team', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await facilitatorBoard(page, baseURL, 'Drawer');
  const panel = page.locator('#team-panel');
  const team = teamOpen(page);
  await expect(panel).toBeHidden();
  await expect(team).toHaveAttribute('aria-expanded', 'false');

  await team.click();
  await expect(panel).toBeVisible();
  await expect(team).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#team-title')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(team).toBeFocused();

  await team.click();
  await page.getByRole('button', { name: 'Close team panel' }).click();
  await expect(panel).toBeHidden();
  await expect(team).toBeFocused();
});

test('at 390×640 the drawer scrolls and its close button stays visible', async ({
  page,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Long team');
  const clients = [];
  for (let i = 1; i <= 12; i += 1) clients.push(await joinByLink(links.teamLink, `Person ${i}`));
  await page.setViewportSize({ width: 390, height: 640 });
  await expect(teamOpen(page)).toHaveText('Team · 13 online');
  await teamOpen(page).click();

  const panel = page.locator('#team-panel');
  expect(await panel.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  await panel.evaluate((node) => (node.scrollTop = node.scrollHeight));
  await expect(page.getByText('Deleted notes (0)')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Close team panel' })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  clients.forEach((client) => client.close());
});

test('crossing 1280 px resets the panel and keeps focus visible', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await facilitatorBoard(page, baseURL, 'Breakpoint');
  const panel = page.locator('#team-panel');
  await teamOpen(page).click();
  await expect(page.locator('#team-title')).toBeFocused();

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(panel).toBeVisible();
  await expect(teamOpen(page)).toBeHidden();
  await expect(page.locator('#team-title')).toBeFocused();

  await page.getByRole('button', { name: 'Hide team panel' }).focus();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(panel).toBeHidden();
  await expect(teamOpen(page)).toBeFocused();
  await expect(teamOpen(page)).toHaveAttribute('aria-expanded', 'false');
});

test('Remove is in the participant ⋯ menu and still confirms', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const links = await facilitatorBoard(page, baseURL, 'Participant menu');
  await joinAs(browser, baseURL, links.teamLink, 'Ben');
  await teamOpen(page).click();
  await expect(page.getByRole('button', { name: 'Actions for Ann' })).toHaveCount(0);
  const trigger = page.getByRole('button', { name: 'Actions for Ben' });
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');

  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const remove = page.getByRole('menuitem', { name: 'Remove Ben' });
  await expect(remove).toBeFocused();
  await expect(remove).toHaveText('Remove');
  await page.keyboard.press('Escape');
  await expect(remove).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.locator('#team-panel')).toBeVisible();

  await trigger.click();
  await remove.click();
  await expect(page.getByRole('dialog')).toContainText('Remove Ben?');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(trigger).toBeFocused();
  await expect(teamMember(page, 'Ben')).toBeVisible();
});

test('a join while the participant menu is open closes it and returns focus to the same trigger', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Join during menu');
  await joinAs(browser, baseURL, links.teamLink, 'Ben');
  await page.getByRole('button', { name: 'Actions for Ben' }).click();
  await expect(page.getByRole('menuitem', { name: 'Remove Ben' })).toBeFocused();

  const cy = await joinByLink(links.teamLink, 'Cy');
  await expect(teamMember(page, 'Cy')).toBeVisible();
  await expect(page.locator('#team-menu')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Actions for Ben' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Actions for Ben' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  cy.close();
});

test('a facilitator demoted with a participant menu open loses it and focus goes to Team', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Menu demoted');
  const sam = await joinAs(browser, baseURL, links.facilitatorLink, 'Sam');
  await sam.getByRole('button', { name: 'Actions for Ann' }).click();
  await expect(sam.getByRole('menuitem', { name: 'Remove Ann' })).toBeFocused();

  await (await menuItem(page, 'Regenerate facilitator link')).click();
  await confirmIn(page, 'Regenerate');

  await expect(teamMember(sam, 'Sam')).toContainText('Team Member');
  await expect(sam.locator('#team-menu')).toBeHidden();
  await expect(sam.getByRole('button', { name: /^Actions for/ })).toHaveCount(0);
  await expect(sam.locator('#team-title')).toBeFocused();
});

test('an offline member reads Offline', async ({ page, baseURL }) => {
  const links = await facilitatorBoard(page, baseURL, 'Offline text');
  const cat = await joinByLink(links.teamLink, 'Cat');
  await expect(teamMember(page, 'Cat')).toContainText('Team Member');
  cat.close();
  await expect(teamMember(page, 'Cat')).toContainText('Team Member · Offline');
  await expect(teamMember(page, 'Ann')).not.toContainText('Offline');
});

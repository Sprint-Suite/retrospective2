const { test, expect } = require('@playwright/test');
const { createBoard, joinWithName, teamMember } = require('./helpers/boards');

const contexts = [];
test.afterEach(async () => {
  for (const context of contexts.splice(0)) await context.close();
});

async function newContext(browser, baseURL) {
  const context = await browser.newContext();
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
  contexts.push(context);
  return context;
}

async function joinAs(browser, baseURL, url, name) {
  const page = await (await newContext(browser, baseURL)).newPage();
  await joinWithName(page, url, name);
  await expect(teamMember(page, name)).toContainText('(You)');
  return page;
}

async function facilitatorBoard(page, baseURL, boardName) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
  const links = await createBoard(page, { boardName, yourName: 'Ann' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await expect(teamMember(page, 'Ann')).toContainText('Facilitator');
  return links;
}

const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());
const stored = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
const seconds = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
const clockOf = async (page) => seconds(await page.locator('#timer-display').textContent());

// Waits until this browser has proven both stored links current.
async function linksVerified(page, boardId) {
  await expect
    .poll(async () => {
      const facil = await stored(page, `retro.facil.${boardId}`);
      return facil?.facilitatorGen !== null && facil?.teamGen !== null;
    })
    .toBe(true);
}

async function confirmIn(page, label) {
  await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click();
}

async function menuItem(page, name) {
  await page.getByRole('button', { name: 'More facilitator actions' }).click();
  return page.getByRole('menuitem', { name });
}

async function lockAndShare(page) {
  await (await menuItem(page, 'Lock board')).click();
  await confirmIn(page, 'Lock board');
  await page.getByRole('button', { name: 'Share new link' }).click();
  await expect.poll(() => clipboard(page)).toMatch(/#t=/);
  return clipboard(page);
}

test('a member sees the clock but no timer controls, Tidy or Remove', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Member view');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  await expect(ben.locator('#timer-display')).toHaveText('05:00');
  await expect(ben.getByRole('button', { name: 'Start timer' })).toBeHidden();
  await expect(ben.getByRole('button', { name: 'Tidy' })).toBeHidden();
  await expect(ben.getByRole('button', { name: /^Remove/ })).toHaveCount(0);

  await expect(page.getByRole('button', { name: 'Start timer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tidy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Ben' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Ann' })).toHaveCount(0);
});

test('the facilitator starts the timer and another browser shows the same time', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Timer');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.getByRole('button', { name: 'Pause timer' })).toBeVisible();
  await expect.poll(() => clockOf(ben)).toBeLessThan(299);
  const [mine, theirs] = await Promise.all([clockOf(page), clockOf(ben)]);
  expect(Math.abs(mine - theirs)).toBeLessThanOrEqual(1);

  await page.getByRole('button', { name: 'Pause timer' }).click();
  await expect(ben.locator('#timer-display')).toHaveText(
    await page.locator('#timer-edit').textContent(),
  );
});

test('a mistyped time shows an error and sends nothing; a good one sets the clock', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Set time');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  await page.locator('#timer-edit').click();
  await page.getByLabel('Timer length, minutes and seconds').fill('0:05');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Enter a time from 0:10 to 60:00, like 5:00');

  await page.getByLabel('Timer length, minutes and seconds').fill('2:30');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(ben.locator('#timer-display')).toHaveText('02:30');
});

test('Lock retires the team link, and Share copies one that admits a newcomer', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Lock and share');
  await expect(page.getByRole('button', { name: 'Invite' })).toBeVisible();

  const fresh = await lockAndShare(page);
  await expect(page.getByText('New team link copied')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Share new link' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Invite' })).toBeVisible();
  expect(fresh).not.toBe(links.teamLink);

  const late = await (await newContext(browser, baseURL)).newPage();
  await joinWithName(late, links.teamLink, 'Late');
  await expect(late.getByRole('heading', { name: 'This board is locked' })).toBeVisible();

  const cy = await joinAs(browser, baseURL, fresh, 'Cy');
  await expect(teamMember(cy, 'Cy')).toContainText('Team Member');
});

test('a refused copy after Share leaves Invite to copy the new link in its own click', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Share copy refused');
  await expect(page.getByRole('button', { name: 'Invite' })).toBeVisible();
  await page.evaluate(() => {
    const real = navigator.clipboard.writeText.bind(navigator.clipboard);
    window.clipboardRefuses = true;
    navigator.clipboard.writeText = (text) =>
      window.clipboardRefuses ? Promise.reject(new Error('refused')) : real(text);
  });

  await (await menuItem(page, 'Lock board')).click();
  await confirmIn(page, 'Lock board');
  await page.getByRole('button', { name: 'Share new link' }).click();
  await expect(page.getByText('New team link ready. Press Invite to copy it.')).toBeVisible();

  await page.evaluate(() => {
    window.clipboardRefuses = false;
  });
  await page.getByRole('button', { name: 'Invite' }).click();
  await expect.poll(() => clipboard(page)).toMatch(/#t=/);
  const fresh = await clipboard(page);
  expect(fresh).not.toBe(links.teamLink);
  const cy = await joinAs(browser, baseURL, fresh, 'Cy');
  await expect(teamMember(cy, 'Cy')).toContainText('Team Member');
});

test('Remove closes the other browser onto the removed screen', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Remove');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  await page.getByRole('button', { name: 'Remove Ben' }).click();
  await expect(page.getByRole('dialog')).toContainText('Remove Ben?');
  await confirmIn(page, 'Remove');

  await expect(
    ben.getByRole('heading', { name: 'You were removed from this board' }),
  ).toBeVisible();
  await expect(
    ben.getByText('The facilitator removed you. Your notes stay on the board.'),
  ).toBeVisible();
  await expect(teamMember(page, 'Ben')).toHaveCount(0);
  expect(await stored(ben, `retro.token.${links.boardId}`)).toBeNull();
});

test('Regenerate drops the second facilitator back in as a member without controls', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Regenerate');
  const sam = await joinAs(browser, baseURL, links.facilitatorLink, 'Sam');
  await expect(sam.locator('#facilitator-actions')).toBeVisible();

  await (await menuItem(page, 'Regenerate facilitator link')).click();
  await confirmIn(page, 'Regenerate');

  await expect(sam.getByText('Another facilitator regenerated the facilitator link')).toBeVisible();
  await expect(teamMember(sam, 'Sam')).toContainText('Team Member');
  await expect(sam.locator('#facilitator-actions')).toBeHidden();
  await expect(sam.getByRole('button', { name: 'Start timer' })).toBeHidden();
  expect(await stored(sam, `retro.facil.${links.boardId}`)).toBeNull();
  await expect.poll(() => clipboard(page)).toMatch(/#f=/);
  expect(await clipboard(page)).not.toBe(links.facilitatorLink);
});

test('never a dead link: a facilitator away during Lock + Share returns to Share new link', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Away during lock');
  const sam = await joinAs(browser, baseURL, links.facilitatorLink, 'Sam');
  await linksVerified(sam, links.boardId);
  const context = sam.context();
  await sam.close();

  await lockAndShare(page);

  const back = await context.newPage();
  await back.goto(links.boardPath);
  await expect(teamMember(back, 'Sam')).toContainText('Facilitator');
  await expect(back.getByRole('button', { name: 'Share new link' })).toBeVisible();
  await expect(back.getByRole('button', { name: 'Invite' })).toBeHidden();
  await expect
    .poll(async () => (await stored(back, `retro.facil.${links.boardId}`)).teamSecret)
    .toBeNull();
});

test('never a dead link: the old facilitator link after Lock + Share copies #f= alone', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Old facilitator link');
  await lockAndShare(page);

  const sam = await joinAs(browser, baseURL, links.facilitatorLink, 'Sam');
  await expect(teamMember(sam, 'Sam')).toContainText('Facilitator');
  await (await menuItem(sam, 'Copy facilitator link')).click();
  await expect.poll(() => clipboard(sam)).toMatch(/#f=/);
  const copied = await clipboard(sam);
  expect(copied).toMatch(/^[^#]+#f=[A-Za-z0-9_-]{43}$/);
  await expect(sam.getByRole('button', { name: 'Invite' })).toBeHidden();

  const tia = await joinAs(browser, baseURL, copied, 'Tia');
  await expect(teamMember(tia, 'Tia')).toContainText('Facilitator');
});

test('never a dead link: a facilitator away while another is removed returns without the old link', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Away during remove');
  await joinAs(browser, baseURL, links.facilitatorLink, 'Bo');
  const cat = await joinAs(browser, baseURL, links.facilitatorLink, 'Cat');
  await linksVerified(cat, links.boardId);
  const context = cat.context();
  await cat.close();

  await page.getByRole('button', { name: 'Remove Bo' }).click();
  await confirmIn(page, 'Remove');
  await expect(teamMember(page, 'Bo')).toHaveCount(0);

  const back = await context.newPage();
  await back.goto(links.boardPath);
  await expect(teamMember(back, 'Cat')).toContainText('Facilitator');
  await back.getByRole('button', { name: 'More facilitator actions' }).click();
  await expect(back.getByRole('menuitem', { name: 'Regenerate facilitator link' })).toBeVisible();
  await expect(back.getByRole('menuitem', { name: 'Copy facilitator link' })).toBeHidden();
});

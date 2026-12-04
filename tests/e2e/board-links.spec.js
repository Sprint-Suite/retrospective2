const { test, expect } = require('@playwright/test');
const {
  joinWithName,
  teamMember,
  newContext,
  closeContexts,
  joinAs,
  facilitatorBoard,
  clipboard,
  confirmIn,
  menuItem,
  lockBoard,
  shareNewLink,
} = require('./helpers/boards');

test.afterEach(closeContexts);

const stored = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);

// Waits until this browser has proven both stored links current.
async function linksVerified(page, boardId) {
  await expect
    .poll(async () => {
      const facil = await stored(page, `retro.facil.${boardId}`);
      return facil?.facilitatorGen !== null && facil?.teamGen !== null;
    })
    .toBe(true);
}

// Makes every clipboard write fail until window.clipboardRefuses is set false.
async function refuseClipboard(page) {
  await page.evaluate(() => {
    const real = navigator.clipboard.writeText.bind(navigator.clipboard);
    window.clipboardRefuses = true;
    navigator.clipboard.writeText = (text) =>
      window.clipboardRefuses ? Promise.reject(new Error('refused')) : real(text);
  });
}

async function lockAndShare(page) {
  await lockBoard(page);
  return shareNewLink(page);
}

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
  await refuseClipboard(page);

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

test('a failed copy after Regenerate points to Copy facilitator link', async ({
  page,
  baseURL,
}) => {
  await facilitatorBoard(page, baseURL, 'Regenerate copy refused');
  await refuseClipboard(page);
  await (await menuItem(page, 'Regenerate facilitator link')).click();
  await confirmIn(page, 'Regenerate');
  await expect(
    page.getByText('New facilitator link ready. Use Copy facilitator link in the ⋯ menu.'),
  ).toBeVisible();
});

test('Issue new team link on a locked board retires the shared team link', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Issue new link');
  await expect(await menuItem(page, 'Issue new team link')).toBeHidden();
  await page.keyboard.press('Escape');
  const shared = await lockAndShare(page);

  await (await menuItem(page, 'Issue new team link')).click();
  await expect(page.getByRole('dialog')).toContainText('The current team link stops working.');
  await confirmIn(page, 'Issue new link');
  await expect.poll(() => clipboard(page)).not.toBe(shared);
  await page.getByRole('button', { name: 'Invite' }).click();
  await expect.poll(() => clipboard(page)).toMatch(/#t=/);
  const fresh = await clipboard(page);
  expect(fresh).not.toBe(shared);

  const late = await (await newContext(browser, baseURL)).newPage();
  await joinWithName(late, shared, 'Late');
  await expect(late.getByRole('heading', { name: 'This board is locked' })).toBeVisible();
  const cy = await joinAs(browser, baseURL, fresh, 'Cy');
  await expect(teamMember(cy, 'Cy')).toContainText('Team Member');
  expect(links.teamLink).not.toBe(fresh);
});

// Drops link events (secrets, board) on this context's board socket while `muted.on`, as if
// they never arrived.
async function mutableLinkEvents(context) {
  const muted = { on: false, dropped: 0 };
  await context.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((frame) => {
      const { type } = JSON.parse(frame);
      if (muted.on && (type === 'secrets' || type === 'board')) muted.dropped += 1;
      else ws.send(frame);
    });
  });
  return muted;
}

test('a share that lost the race, with no team link held, says so and the next Share works', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Stale share');
  await lockBoard(page);
  const context = await newContext(browser, baseURL);
  const muted = await mutableLinkEvents(context);
  const sam = await context.newPage();
  await joinWithName(sam, links.facilitatorLink, 'Sam');
  const share = sam.getByRole('button', { name: 'Share new link' });
  await expect(share).toBeVisible();

  muted.on = true;
  await shareNewLink(page);
  await expect.poll(() => muted.dropped).toBeGreaterThanOrEqual(2);
  muted.on = false;

  await share.click();
  await expect(
    sam.getByText(
      'Another facilitator just issued a new team link. ' +
        'Ask them for it, or press Share new link to issue another.',
    ),
  ).toBeVisible();
  await expect(sam.getByRole('button', { name: 'Invite' })).toBeHidden();
  await expect(share).toBeVisible();

  await shareNewLink(sam);
  await expect(sam.getByText('New team link copied')).toBeVisible();
  await expect(sam.getByRole('button', { name: 'Invite' })).toBeVisible();
});

test('opening a #f= link keeps the team link this browser already proved', async ({
  page,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Fragment merge');
  await linksVerified(page, links.boardId);
  const key = `retro.facil.${links.boardId}`;
  const { facilitatorSecret, teamSecret } = await stored(page, key);

  await page.goto('about:blank');
  await page.goto(`${links.boardPath}#f=${facilitatorSecret}`);
  await expect(teamMember(page, 'Ann')).toContainText('Facilitator');
  await expect(page.getByRole('button', { name: 'Invite' })).toBeVisible();
  expect((await stored(page, key)).teamSecret).toBe(teamSecret);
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

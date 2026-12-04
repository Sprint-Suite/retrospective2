const { test, expect } = require('@playwright/test');
const {
  closeContexts,
  facilitatorBoard,
  clipboard,
  menuItem,
  lockBoard,
  shareNewLink,
  stored,
  linksVerified,
} = require('./helpers/boards');

test.afterEach(closeContexts);

// A second tab of the same browser, proven current on the board.
async function secondTab(page, links) {
  const tab = await page.context().newPage();
  await tab.goto(links.boardPath);
  await expect(tab.getByRole('button', { name: 'Invite' })).toBeVisible();
  return tab;
}

// A second tab whose every stored-link change is held between its read and its write until
// the test releases it; its first is the welcome's board.
async function heldTab(page, links) {
  const tab = await page.context().newPage();
  await tab.addInitScript(() => {
    window.facilGates = [];
    window.__facilDelay = () => new Promise((resolve) => window.facilGates.push(resolve));
  });
  await tab.goto(links.boardPath);
  return tab;
}

const heldWrites = (tab) => tab.evaluate(() => window.facilGates.length);

test('a tab held mid-write cannot lower the shared team watermark after a Lock', async ({
  page,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Held tab');
  await linksVerified(page, links.boardId);
  const key = `retro.facil.${links.boardId}`;
  const tabB = await heldTab(page, links);
  await expect.poll(() => heldWrites(tabB)).toBe(1);

  await lockBoard(page);
  await expect(await menuItem(page, 'Issue new team link')).toBeVisible();
  await page.keyboard.press('Escape');
  expect((await stored(page, key)).teamSeen).toBe(1);

  await tabB.evaluate(() => window.facilGates.shift()());
  await expect.poll(async () => (await stored(page, key)).teamSeen).toBe(2);
  await tabB.close();

  const after = await stored(page, key);
  expect(after.teamSeen).toBe(2);
  expect(after.teamSecret).toBeNull();
  const fresh = await page.context().newPage();
  await fresh.goto(links.boardPath);
  await expect(fresh.getByRole('button', { name: 'Share new link' })).toBeVisible();
  await expect(fresh.getByRole('button', { name: 'Invite' })).toBeHidden();
});

test('after another tab Locks and Shares, Invite copies only the new team link', async ({
  page,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Two tabs');
  await linksVerified(page, links.boardId);
  const tabB = await secondTab(page, links);

  await lockBoard(page);
  await expect(tabB.getByRole('button', { name: 'Invite' })).toBeHidden();
  const fresh = await shareNewLink(page);
  await tabB.evaluate(() => navigator.clipboard.writeText('nothing copied'));
  await tabB.getByRole('button', { name: 'Invite' }).click();
  await expect.poll(() => clipboard(tabB)).not.toBe('nothing copied');
  expect(await clipboard(tabB)).toBe(fresh);
  expect(fresh).not.toBe(links.teamLink);
});

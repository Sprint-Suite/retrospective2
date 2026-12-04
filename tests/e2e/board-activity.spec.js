const { test, expect } = require('@playwright/test');
const { createBoard, joinWithName } = require('./helpers/boards');
const { joinByLink } = require('./helpers/wsClient');

// A (page) created the board, so is a facilitator; B is a member; Cat authors the note.
const NOTE = { x: 720, y: 200, w: 180, h: 130 };
const REF = '#1';
const TEXT = 'Ship it on Friday';

const opened = [];
test.afterEach(async () => {
  for (const close of opened.splice(0)) await close();
});

const probe = (page, name, ...args) =>
  page.evaluate(([fn, rest]) => window.retroBoard[fn](...rest), [name, args]);

async function openBoard(page) {
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
}

async function seededBoard(page, boardName) {
  const links = await createBoard(page, { boardName, yourName: 'Ann' });
  await openBoard(page);
  const cat = await joinByLink(links.teamLink, 'Cat');
  opened.push(() => cat.close());
  const item = await cat.create(NOTE);
  await cat.save(item.id, item.version, TEXT);
  await page.waitForFunction((r) => window.retroBoard.rect(r), REF);
  return links;
}

async function member(browser, links) {
  const context = await browser.newContext();
  opened.push(() => context.close());
  const guest = await context.newPage();
  await joinWithName(guest, links.teamLink, 'Ben');
  await guest.waitForFunction((r) => window.retroBoard?.rect(r), REF);
  return guest;
}

async function select(page) {
  const box = await probe(page, 'rect', REF);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

test('a member sees no Delete; a facilitator deletes and restores, and the team follows', async ({
  page,
  browser,
}) => {
  const links = await seededBoard(page, 'Delete and restore');
  const guest = await member(browser, links);

  await select(guest);
  await expect(guest.getByRole('button', { name: 'Create action' })).toBeVisible();
  await expect(guest.getByRole('button', { name: 'Delete' })).toBeHidden();

  await select(page);
  await expect(page.getByRole('button', { name: 'Delete' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete' }).click();

  await expect.poll(() => probe(guest, 'rect', REF)).toBeNull();
  await expect(guest.locator('#activity-panel')).toContainText('Ann deleted #1');
  await expect(page.locator('.act-deleted')).toContainText(`#1 "${TEXT}"`);

  await page.locator('.act-deleted').getByRole('button', { name: 'Restore' }).click();
  await expect.poll(() => probe(guest, 'rect', REF)).not.toBeNull();
  await expect.poll(() => probe(guest, 'label', REF)).toBe(TEXT);
  await expect(guest.locator('#activity-panel')).toContainText('Ann restored #1');
});

test('Delete on the keyboard removes the selected note', async ({ page }) => {
  await seededBoard(page, 'Keyboard delete');
  await select(page);
  await page.keyboard.press('Delete');
  await expect.poll(() => probe(page, 'rect', REF)).toBeNull();
  await expect(page.locator('.act-deleted')).toContainText('#1');
});

test('an unrelated event keeps both lists scrolled and the Restore button in place', async ({
  page,
}) => {
  const links = await createBoard(page, { boardName: 'Panel scroll', yourName: 'Ann' });
  await openBoard(page);
  const cat = await joinByLink(links.teamLink, 'Cat');
  opened.push(() => cat.close());
  for (let i = 0; i < 15; i += 1) {
    const item = await cat.create({ ...NOTE, y: 100 + i * 20 });
    await cat.request({ type: 'delete', itemId: item.id }, 'item_deleted');
  }
  const lists = page.locator('#activity-panel .act-list');
  await expect(page.locator('.act-deleted .act-row')).toHaveCount(15);
  await lists.evaluateAll((uls) => uls.forEach((ul) => (ul.scrollTop = 120)));
  const button = await page.locator('.act-deleted .act-restore').nth(5).elementHandle();
  await cat.create({ ...NOTE, x: 40 });
  await expect(page.locator('#activity-panel')).toContainText('Cat added #16');
  const tops = await lists.evaluateAll((uls) => uls.map((ul) => ul.scrollTop));
  expect(tops[0]).toBeGreaterThanOrEqual(120);
  expect(tops[1]).toBe(120);
  expect(await button.evaluate((node) => node.isConnected)).toBe(true);
});

// Routes the page's board socket so the test can cut it and hold reconnection off.
async function cuttableSocket(page) {
  const route = { live: true, server: null, stuck: null };
  await page.routeWebSocket(/\/ws$/, (ws) => {
    if (route.live) route.server = ws.connectToServer();
    else route.stuck = ws;
  });
  return route;
}

test('while reconnecting the Note tool and Restore are disabled, and come back on welcome', async ({
  page,
}) => {
  const route = await cuttableSocket(page);
  const links = await createBoard(page, { boardName: 'Offline controls', yourName: 'Ann' });
  await openBoard(page);
  const cat = await joinByLink(links.teamLink, 'Cat');
  opened.push(() => cat.close());
  const item = await cat.create(NOTE);
  await cat.request({ type: 'delete', itemId: item.id }, 'item_deleted');
  const noteTool = page.locator('#note-tool');
  const restoreButton = page.locator('.act-deleted .act-restore');
  await expect(restoreButton).toBeEnabled();
  await expect(noteTool).toBeEnabled();

  route.live = false;
  await route.server.close();
  await expect(noteTool).toBeDisabled();
  await expect(noteTool).toHaveAttribute('title', 'Reconnecting…');
  await expect(restoreButton).toBeDisabled();
  await expect.poll(() => route.stuck !== null).toBe(true);

  route.live = true;
  await route.stuck.close();
  await expect(noteTool).toBeEnabled({ timeout: 10_000 });
  await expect(restoreButton).toBeEnabled();
  await restoreButton.click();
  await expect.poll(() => probe(page, 'rect', REF)).not.toBeNull();
});

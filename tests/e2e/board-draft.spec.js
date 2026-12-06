const { test, expect } = require('@playwright/test');
const { createBoard } = require('./helpers/boards');
const { probe, toClient } = require('./helpers/canvas');
const { joinByLink } = require('./helpers/wsClient');

const AMBIGUOUS = 'You were disconnected while adding this. Check the board before saving again.';
// A board point inside Start Doing.
const START = { x: 900, y: 300 };

const opened = [];
test.afterEach(async () => {
  for (const close of opened.splice(0)) await close();
});

const editorArea = (page) => page.locator('.cv-editor textarea');
const noteTool = (page) => page.locator('#note-tool');

async function openBoard(page, boardName) {
  const links = await createBoard(page, { boardName, yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
  return links;
}

// The items the server holds now, as a fresh participant's welcome shows them.
async function serverItems(links) {
  const peek = await joinByLink(links.teamLink, 'Peek');
  const welcome = await peek.next((m) => m.type === 'welcome');
  peek.close();
  return welcome.items;
}

async function placeDraft(page, at = START) {
  await expect(noteTool(page)).toBeEnabled();
  await noteTool(page).click();
  await expect(noteTool(page)).toHaveAttribute('aria-pressed', 'true');
  const point = await toClient(page, at);
  await page.mouse.click(point.x, point.y);
  await expect(editorArea(page)).toBeFocused();
}

test('a draft typed and saved with Ctrl+Enter becomes one note in Start Doing', async ({
  page,
}) => {
  const links = await openBoard(page, 'Draft save');
  const cat = await joinByLink(links.teamLink, 'Cat');
  opened.push(() => cat.close());
  await placeDraft(page);
  await page.keyboard.type('x');
  expect(await serverItems(links)).toEqual([]);
  expect(cat.seen.some((m) => m.type === 'item_created')).toBe(false);

  await page.keyboard.press('Control+Enter');
  const created = await cat.next((m) => m.type === 'item_created');
  expect(created.item.text).toBe('x');
  await expect.poll(() => probe(page, 'label', '#1')).toBe('x');
  expect(await probe(page, 'column', '#1')).toBe('start');
  await expect(editorArea(page)).toBeHidden();
  await expect(noteTool(page)).toBeFocused();
  expect(await serverItems(links)).toHaveLength(1);
});

test('Esc on an empty draft leaves nothing on the server or in Deleted notes', async ({ page }) => {
  const links = await openBoard(page, 'Draft escape');
  await placeDraft(page);
  await page.keyboard.press('Escape');
  await expect(editorArea(page)).toBeHidden();
  expect(await serverItems(links)).toEqual([]);
  await expect(page.getByText('Deleted notes (0)')).toBeAttached();
  await expect(noteTool(page)).toBeFocused();
});

test('Cancel by mouse discards a typed draft and returns focus to Add note', async ({ page }) => {
  const links = await openBoard(page, 'Draft cancel mouse');
  await placeDraft(page);
  await page.keyboard.type('never sent');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(editorArea(page)).toBeHidden();
  await expect(noteTool(page)).toBeFocused();
  expect(await serverItems(links)).toEqual([]);
  await expect(page.getByText('Deleted notes (0)')).toBeAttached();
});

test('Tab then Enter reaches Cancel without saving first', async ({ page }) => {
  const links = await openBoard(page, 'Draft cancel keys');
  await placeDraft(page);
  await page.keyboard.type('never sent');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(editorArea(page)).toBeHidden();
  await expect(noteTool(page)).toBeFocused();
  expect(await serverItems(links)).toEqual([]);
});

test('a touch tap on Cancel discards a typed draft', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true });
  opened.push(() => context.close());
  const page = await context.newPage();
  const links = await openBoard(page, 'Draft cancel touch');
  await noteTool(page).tap();
  const point = await toClient(page, START);
  await page.touchscreen.tap(point.x, point.y);
  await expect(editorArea(page)).toBeFocused();
  await page.keyboard.type('never sent');
  await page.getByRole('button', { name: 'Cancel' }).tap();
  await expect(editorArea(page)).toBeHidden();
  await expect(noteTool(page)).toBeFocused();
  expect(await serverItems(links)).toEqual([]);
});

// Passes the first texted create to the server, then cuts that socket before its reply.
async function cutAfterCreate(page) {
  const route = { cut: false };
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    let dead = false;
    server.onMessage((frame) => dead || ws.send(frame));
    ws.onMessage((frame) => {
      server.send(frame);
      const msg = JSON.parse(frame);
      if (route.cut || msg.type !== 'create' || !msg.text) return;
      route.cut = dead = true;
      server.close();
      ws.close();
    });
  });
}

test('a save cut off before its reply warns, and blur then sends nothing', async ({ page }) => {
  await cutAfterCreate(page);
  const links = await openBoard(page, 'Draft ambiguous');
  await placeDraft(page);
  await page.keyboard.type('maybe');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(AMBIGUOUS)).toBeVisible({ timeout: 15_000 });
  await expect(editorArea(page)).toHaveValue('maybe');

  await page.evaluate(() => document.activeElement.blur());
  await page.waitForTimeout(500);
  await expect(page.getByText(AMBIGUOUS)).toBeVisible();
  expect(await serverItems(links)).toHaveLength(1);
});

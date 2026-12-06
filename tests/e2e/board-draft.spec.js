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

const inside = (inner, outer) =>
  inner.y >= outer.y - 1 &&
  inner.y + inner.height <= outer.y + outer.height + 1 &&
  inner.x >= outer.x - 1 &&
  inner.x + inner.width <= outer.x + outer.width + 1;

test('a draft held open past the lease renewal sends nothing', async ({ page }) => {
  const sent = [];
  page.on('websocket', (ws) => ws.on('framesent', ({ payload }) => sent.push(payload)));
  await openBoard(page, 'Draft held');
  await page.clock.install();
  await placeDraft(page);
  await page.keyboard.type('held');
  const before = sent.length;
  await page.clock.runFor(25_000);
  expect(sent.slice(before)).toEqual([]);
  await expect(editorArea(page)).toHaveValue('held');
});

// The stage's box once the page's entrance motion has finished.
async function settledStage(page) {
  const stage = page.locator('#board-stage');
  let before = null;
  await expect
    .poll(async () => {
      const box = await stage.boundingBox();
      const still = before !== null && box.y === before.y;
      before = box;
      return still;
    })
    .toBe(true);
  return before;
}

for (const [label, zoomOuts] of [
  ['at fit zoom', 0],
  ['at zoom min', 4],
]) {
  test(`${label} a draft placed at the stage bottom shows Save and Cancel`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openBoard(page, `Draft foot ${label}`);
    for (let i = 0; i < zoomOuts; i++) await page.getByRole('button', { name: 'Zoom out' }).click();
    await expect(noteTool(page)).toBeEnabled();
    await noteTool(page).click();
    const stage = await settledStage(page);
    const column = await toClient(page, START);
    await page.mouse.click(column.x, stage.y + stage.height - 4);
    await expect(editorArea(page)).toBeFocused();
    for (const name of ['Save', 'Cancel']) {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox();
      expect(inside(box, stage), `${name} ${JSON.stringify(box)}`).toBe(true);
    }
  });
}

test('at zoom min a draft at the board left edge keeps Save and Cancel inside the stage', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openBoard(page, 'Draft foot left edge');
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(noteTool(page)).toBeEnabled();
  await noteTool(page).click();
  const stage = await settledStage(page);
  const edge = await toClient(page, { x: 1, y: 300 });
  await page.mouse.click(edge.x, edge.y);
  await expect(editorArea(page)).toBeFocused();
  for (const name of ['Save', 'Cancel']) {
    const box = await page.getByRole('button', { name, exact: true }).boundingBox();
    expect(inside(box, stage), `${name} ${JSON.stringify(box)}`).toBe(true);
  }
});

test('Cancel is disabled while a save is in flight', async ({ page }) => {
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((frame) => ws.send(frame));
    ws.onMessage((frame) => JSON.parse(frame).text || server.send(frame));
  });
  await openBoard(page, 'Draft in flight');
  await placeDraft(page);
  await page.keyboard.type('pending');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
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

test('a save cut off before its reply warns, blur sends nothing, Ctrl+Enter saves again', async ({
  page,
}) => {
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

  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();
  await editorArea(page).focus();
  await page.keyboard.press('Control+Enter');
  await expect(editorArea(page)).toBeHidden();
  await expect.poll(async () => (await serverItems(links)).length).toBe(2);
});

const { test, expect } = require('@playwright/test');
const { createBoard } = require('./helpers/boards');
const { joinByLink } = require('./helpers/wsClient');
const { probe, select } = require('./helpers/canvas');

// David (page) created the board; Cat wrote #1 over a socket.
async function boardWithNote(page) {
  const links = await createBoard(page, { boardName: 'Owner refused', yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
  const cat = await joinByLink(links.teamLink, 'Cat');
  const item = await cat.create({ x: 440, y: 100, w: 180, h: 130 });
  await cat.save(item.id, item.version, 'Flaky deploys');
  await page.waitForFunction(() => window.retroBoard.label('#1') !== '');
  return cat;
}

// Points every set_owner at an item that does not exist, so the server refuses it gone.
async function ownerChangesGoAstray(page) {
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((frame) => {
      const msg = JSON.parse(frame);
      const astray = msg.type === 'set_owner' ? { ...msg, itemId: 'z'.repeat(22) } : msg;
      server.send(JSON.stringify(astray));
    });
  });
}

test('a refused owner change is shown', async ({ page }) => {
  await ownerChangesGoAstray(page);
  const cat = await boardWithNote(page);
  const create = page.getByRole('button', { name: 'Create action' });
  await expect(async () => {
    await select(page, '#1');
    await expect(create).toBeVisible({ timeout: 1000 });
  }).toPass();
  await create.click();
  await expect(page.getByLabel('Note text')).toBeFocused();
  await page.keyboard.press('Escape');

  await select(page, 'A1');
  await page.getByRole('button', { name: 'Owner' }).click();
  await page.getByLabel('Action owner').fill('Alex');
  await page.getByLabel('Action owner').press('Enter');
  await expect(page.getByText('That note is no longer on the board')).toBeVisible();
  expect(await probe(page, 'owner', 'A1')).toBeNull();
  cat.close();
});

const { test, expect } = require('@playwright/test');
const { createBoard, joinWithName, stored } = require('./helpers/boards');

// A stored facilitator secret the board refuses, with watermarks from earlier events.
const REFUSED = {
  facilitatorSecret: 'A'.repeat(43),
  facilitatorGen: 1,
  facilitatorSeen: 3,
  teamSecret: null,
  teamGen: null,
  teamSeen: 2,
  epoch: 0,
};

test('a refused stored facilitator link is cleared to a tombstone, not deleted', async ({
  page,
  browser,
}) => {
  const { boardPath, boardId } = await createBoard(page, { boardName: 'Refused', yourName: 'Ann' });
  const key = `retro.facil.${boardId}`;
  const context = await browser.newContext();
  const tab = await context.newPage();
  await tab.goto('/');
  await tab.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [key, REFUSED]);

  await joinWithName(tab, boardPath, 'Zed');
  await expect(tab.getByRole('heading', { name: /This link isn't valid/ })).toBeVisible();
  await expect.poll(async () => (await stored(tab, key))?.epoch).toBe(1);
  const after = await stored(tab, key);
  expect([after.facilitatorSecret, after.teamSecret]).toEqual([null, null]);
  expect([after.teamSeen, after.facilitatorSeen]).toEqual([2, 3]);
  await context.close();
});

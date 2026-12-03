const { expect } = require('@playwright/test');

// Creates a board through the splash (Turnstile test keys always pass) and
// returns the links shown on the success panel.
async function createBoard(page, { boardName, yourName }) {
  await page.goto('/');
  await page.getByLabel('Board name').fill(boardName);
  await page.getByLabel('Your name').fill(yourName);
  const create = page.getByRole('button', { name: 'Create board' });
  await expect(create).toBeEnabled({ timeout: 20000 });
  await create.click();
  await expect(page.locator('#created-panel')).toBeVisible();
  const teamLink = await page.locator('#team-link').inputValue();
  const facilitatorLink = await page.locator('#facilitator-link').inputValue();
  const boardPath = await page.getByRole('link', { name: 'Open board' }).getAttribute('href');
  return { teamLink, facilitatorLink, boardPath, boardId: boardPath.split('/').pop() };
}

async function joinWithName(page, url, name) {
  await page.goto(url);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join board' }).click();
}

function teamMember(page, name) {
  return page
    .locator('#team-list li')
    .filter({ has: page.locator('.member-name', { hasText: name }) });
}

module.exports = { createBoard, joinWithName, teamMember };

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

const contexts = [];

// Pages opened through newContext/joinAs live until closeContexts() runs in afterEach.
async function allowClipboard(context, baseURL) {
  // WebKit has no clipboard permission to grant; its tests cannot read what Share copied.
  if (context.browser().browserType().name() !== 'webkit') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
  }
}

async function newContext(browser, baseURL) {
  const context = await browser.newContext();
  await allowClipboard(context, baseURL);
  contexts.push(context);
  return context;
}

async function closeContexts() {
  for (const context of contexts.splice(0)) await context.close();
}

async function joinAs(browser, baseURL, url, name) {
  const page = await (await newContext(browser, baseURL)).newPage();
  await joinWithName(page, url, name);
  await expect(teamMember(page, name)).toContainText('(You)');
  return page;
}

async function facilitatorBoard(page, baseURL, boardName) {
  await allowClipboard(page.context(), baseURL);
  const links = await createBoard(page, { boardName, yourName: 'Ann' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await expect(teamMember(page, 'Ann')).toContainText('Facilitator');
  return links;
}

const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

async function confirmIn(page, label) {
  await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click();
}

async function menuItem(page, name) {
  await page.getByRole('button', { name: 'Board options' }).click();
  return page.getByRole('menuitem', { name });
}

// Opens the participant menu on that person's Team row and picks Remove.
async function removeMember(page, name) {
  await page.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: `Remove ${name}` }).click();
}

async function lockBoard(page) {
  await (await menuItem(page, 'Lock board')).click();
  await confirmIn(page, 'Lock board');
}

async function shareNewLink(page) {
  await page.getByRole('button', { name: 'Share new link' }).click();
  await expect.poll(() => clipboard(page)).toMatch(/#t=/);
  return clipboard(page);
}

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

module.exports = {
  createBoard,
  joinWithName,
  teamMember,
  newContext,
  closeContexts,
  joinAs,
  facilitatorBoard,
  clipboard,
  confirmIn,
  menuItem,
  removeMember,
  lockBoard,
  shareNewLink,
  stored,
  linksVerified,
};

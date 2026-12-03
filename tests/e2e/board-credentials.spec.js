const { test, expect } = require('@playwright/test');
const { createBoard, joinWithName, teamMember } = require('./helpers/boards');

const STALE = 'S'.repeat(43);
const WRONG = 'W'.repeat(43);
const DAY = 24 * 3600 * 1000;

const stored = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);
const store = (page, key, value) =>
  page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]);
const teamSecretOf = (teamLink) => new URL(teamLink).hash.slice('#t='.length);

async function newPage(browser, baseURL) {
  const context = await browser.newContext();
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
  return { context, page: await context.newPage() };
}

async function joinAs(page, url, name) {
  await joinWithName(page, url, name);
  await expect(teamMember(page, name)).toContainText('(You)');
}

test('a valid token with a wrong facilitator secret keeps the token and rejoins', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await createBoard(page, { boardName: 'Wrong f', yourName: 'David' });
  const { context, page: alex } = await newPage(browser, baseURL);
  await joinAs(alex, links.teamLink, 'Alex');
  const token = await stored(alex, `retro.token.${links.boardId}`);

  await alex.goto(`${links.boardPath}#f=${WRONG}&t=${teamSecretOf(links.teamLink)}`);
  await expect(teamMember(alex, 'Alex')).toContainText('(You)');
  await expect(teamMember(alex, 'Alex')).toContainText('Team Member');
  expect(await stored(alex, `retro.token.${links.boardId}`)).toBe(token);
  expect(await stored(alex, `retro.facil.${links.boardId}`)).toBeNull();
  await context.close();
});

test('a stale token with a good team link joins as a new member and drops the token', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await createBoard(page, { boardName: 'Stale team', yourName: 'David' });
  const { context, page: nia } = await newPage(browser, baseURL);
  await nia.goto('/');
  await store(nia, `retro.token.${links.boardId}`, STALE);

  await joinAs(nia, links.teamLink, 'Nia');
  await expect(teamMember(nia, 'Nia')).toContainText('Team Member');
  const token = await stored(nia, `retro.token.${links.boardId}`);
  expect(token).not.toBe(STALE);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await context.close();
});

test('a stale token with a stored facilitator secret keeps it, and Invite works', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await createBoard(page, { boardName: 'Stale facil', yourName: 'David' });
  const { context, page: sam } = await newPage(browser, baseURL);
  await joinAs(sam, links.facilitatorLink, 'Sam');
  const facil = await stored(sam, `retro.facil.${links.boardId}`);
  await store(sam, `retro.token.${links.boardId}`, STALE);

  await joinAs(sam, links.boardPath, 'Sam again');
  await expect(teamMember(sam, 'Sam again')).toContainText('Facilitator');
  expect(await stored(sam, `retro.facil.${links.boardId}`)).toBe(facil);
  await sam.getByRole('button', { name: 'Invite' }).click();
  expect(await sam.evaluate(() => navigator.clipboard.readText())).toBe(links.teamLink);
  await context.close();
});

test('a stale token with nothing else says the link is not valid and forgets the board', async ({
  page,
}) => {
  const links = await createBoard(page, { boardName: 'Stale only', yourName: 'David' });
  const id = links.boardId;
  await page.evaluate((k) => localStorage.removeItem(k), `retro.facil.${id}`);
  await store(page, `retro.token.${id}`, STALE);
  await page.goto(links.boardPath);
  await expect(
    page.getByRole('heading', { name: "This link isn't valid, or the board has been deleted." }),
  ).toBeVisible();
  expect(await stored(page, `retro.token.${id}`)).toBeNull();
  expect(await stored(page, `retro.board.${id}`)).toBeNull();
});

test('a bookmark past its stored expiry shows the expired screen and purges it', async ({
  page,
}) => {
  const links = await createBoard(page, { boardName: 'Old board', yourName: 'David' });
  const id = links.boardId;
  const past = Date.now() - DAY;
  const info = JSON.parse(await stored(page, `retro.board.${id}`));
  const facil = JSON.parse(await stored(page, `retro.facil.${id}`));
  await store(page, `retro.board.${id}`, JSON.stringify({ ...info, expiresAt: past }));
  await store(page, `retro.facil.${id}`, JSON.stringify({ ...facil, expiresAt: past }));
  await store(page, `retro.token.${'C'.repeat(22)}`, STALE);
  await store(page, `retro.board.${'C'.repeat(22)}`, JSON.stringify({ expiresAt: past }));

  await page.goto(links.boardPath);
  await expect(page.getByRole('heading', { name: 'This board has expired' })).toBeVisible();
  const left = await page.evaluate(() =>
    Object.keys(localStorage).filter((k) => k.startsWith('retro.')),
  );
  expect(left).toEqual([]);
});

test('a malformed fragment clears no stored credential', async ({ page }) => {
  const links = await createBoard(page, { boardName: 'Malformed', yourName: 'David' });
  const keys = ['token', 'facil', 'board'].map((k) => `retro.${k}.${links.boardId}`);
  const before = await Promise.all(keys.map((k) => stored(page, k)));
  await page.goto(`${links.boardPath}#t=not-a-secret`);
  await expect(page.getByRole('heading', { name: "This link isn't valid" })).toBeVisible();
  expect(await Promise.all(keys.map((k) => stored(page, k)))).toEqual(before);
  expect(before.every((v) => v !== null)).toBe(true);
});

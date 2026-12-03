const { test, expect } = require('@playwright/test');
const { createBoard, joinWithName, teamMember } = require('./helpers/boards');

const SECRET_SHAPE = '[A-Za-z0-9_-]{43}';
const MARKUP_BOARD = '<img src=x onerror=window.pwned=1>';
const MARKUP_PERSON = '<img src=x onerror=pwned=1>';

async function expectNoFragment(page) {
  await expect.poll(() => page.evaluate(() => location.href)).not.toContain('#');
}

async function dotColour(page, name) {
  return teamMember(page, name)
    .locator('.member-dot')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
}

test('creating a board shows both links, and the splash remembers it', async ({ page }) => {
  const links = await createBoard(page, { boardName: 'Sprint 42 retro', yourName: 'David' });
  expect(new URL(page.url()).pathname).toBe('/');
  expect(links.teamLink).toMatch(new RegExp(`/b/[A-Za-z0-9_-]{22}#t=${SECRET_SHAPE}$`));
  expect(links.facilitatorLink).toMatch(
    new RegExp(`/b/[A-Za-z0-9_-]{22}#f=${SECRET_SHAPE}&t=${SECRET_SHAPE}$`),
  );
  expect(links.boardPath).toMatch(/^\/b\/[A-Za-z0-9_-]{22}$/);
  await expect(page.getByText('keep this private', { exact: false })).toBeVisible();

  await page.reload();
  const saved = page.locator('#your-boards li', { hasText: 'Sprint 42 retro' });
  await expect(saved).toBeVisible();
  await saved.getByRole('link', { name: 'Open' }).click();

  await expect(page.locator('#board-title')).toHaveText('Sprint 42 retro');
  await expectNoFragment(page);
  await expect(page.locator('#board-expiry')).toContainText('Deleted automatically on');
  await expect(teamMember(page, 'David')).toContainText('(You)');
  await expect(teamMember(page, 'David')).toContainText('Facilitator');
  await expect(page.getByRole('button', { name: 'Invite' })).toBeVisible();
});

test('a team member joins by name, both see each other, and a reload keeps identity', async ({
  page,
  browser,
}) => {
  const links = await createBoard(page, { boardName: 'Join test', yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await expect(teamMember(page, 'David')).toBeVisible();

  const alexContext = await browser.newContext();
  const alex = await alexContext.newPage();
  await joinWithName(alex, links.teamLink, 'Alex');
  await expectNoFragment(alex);

  for (const p of [page, alex]) {
    await expect(teamMember(p, 'David')).toContainText('Facilitator');
    await expect(teamMember(p, 'Alex')).toContainText('Team Member');
  }
  await expect(teamMember(alex, 'Alex')).toContainText('(You)');
  expect(await dotColour(page, 'David')).not.toBe(await dotColour(page, 'Alex'));
  await expect(alex.getByRole('button', { name: 'Invite' })).toBeHidden();

  await alex.reload();
  await expect(teamMember(alex, 'Alex')).toContainText('(You)');
  await expect(alex.locator('#name-prompt')).toBeHidden();
  await expect(alex.locator('#team-list li')).toHaveCount(2);
  await alexContext.close();
});

test('the facilitator link grants the role, and its Invite link lets a third person join', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await createBoard(page, { boardName: 'Facilitator test', yourName: 'David' });

  const samContext = await browser.newContext();
  await samContext.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
  const sam = await samContext.newPage();
  await joinWithName(sam, links.facilitatorLink, 'Sam');
  await expectNoFragment(sam);
  await expect(teamMember(sam, 'Sam')).toContainText('Facilitator');

  await sam.getByRole('button', { name: 'Invite' }).click();
  const invite = await sam.evaluate(() => navigator.clipboard.readText());
  expect(invite).toBe(links.teamLink);

  const priyaContext = await browser.newContext();
  const priya = await priyaContext.newPage();
  await joinWithName(priya, invite, 'Priya');
  await expect(teamMember(priya, 'Priya')).toContainText('Team Member');
  await expect(teamMember(sam, 'Priya')).toBeVisible();
  await Promise.all([samContext.close(), priyaContext.close()]);
});

test('a garbled team link says the link is not valid and leaves no fragment', async ({
  page,
  browser,
}) => {
  const links = await createBoard(page, { boardName: 'Garbled test', yourName: 'David' });
  const context = await browser.newContext();
  const guest = await context.newPage();

  await guest.goto(`${links.boardPath}#t=not-a-secret`);
  await expect(guest.getByRole('heading', { name: "This link isn't valid" })).toBeVisible();
  await expectNoFragment(guest);

  await joinWithName(guest, `${links.boardPath}#t=${'A'.repeat(43)}`, 'Mallory');
  await expect(guest.getByRole('heading', { name: "This link isn't valid" })).toBeVisible();
  await expectNoFragment(guest);
  await context.close();
});

test('markup in board and person names renders as text', async ({ page }) => {
  await createBoard(page, { boardName: MARKUP_BOARD, yourName: MARKUP_PERSON });
  await page.reload();
  await expect(page.locator('#your-boards li', { hasText: MARKUP_BOARD })).toBeVisible();
  await page.locator('#your-boards li', { hasText: MARKUP_BOARD }).getByRole('link').click();

  await expect(page.locator('#board-title')).toHaveText(MARKUP_BOARD);
  await expect(teamMember(page, MARKUP_PERSON)).toBeVisible();
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
  expect(await page.locator('#board-title img, #team-list img').count()).toBe(0);
});

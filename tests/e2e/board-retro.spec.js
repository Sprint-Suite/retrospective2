const { test, expect } = require('@playwright/test');
const {
  teamMember,
  closeContexts,
  joinAs,
  facilitatorBoard,
  confirmIn,
  lockBoard,
  shareNewLink,
} = require('./helpers/boards');
const { probe, dragTo, select, closeEditor, toClient } = require('./helpers/canvas');

test.afterEach(closeContexts);
test.setTimeout(90000);

// All Actions-column work needs the whole board on screen; the iPad's own viewport scrolls it.
const WIDE = { width: 1800, height: 1000 };

async function joinWide(browser, baseURL, url, name) {
  const page = await joinAs(browser, baseURL, url, name);
  await page.setViewportSize(WIDE);
  return page;
}

// The tidy grid's first slot, where the lowest-numbered note lands.
const FIRST_SLOT = { x: 13, y: 72, w: 180, h: 130 };

const REFS = ['#1', '#2', '#3', '#4', 'A1'];

// Places a note with the Note tool at a board point, types its text and saves it.
async function addNote(page, at, text, ref) {
  const tool = page.getByRole('button', { name: 'Note', exact: true });
  await expect(tool).toBeEnabled();
  await tool.click();
  const point = await toClient(page, at);
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('.cv-editor textarea')).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => probe(page, 'label', ref)).toBe(text);
}

async function seeNotes(page, count) {
  await expect.poll(() => probe(page, 'label', `#${count}`)).not.toBeNull();
}

async function runTimer(facilitator, members) {
  await facilitator.locator('#timer-edit').click();
  await facilitator.getByLabel('Timer length, minutes and seconds').fill('00:10');
  await facilitator.getByRole('button', { name: 'Set', exact: true }).click();
  for (const page of members) await expect(page.locator('#timer-display')).toHaveText('00:10');
  await facilitator.getByRole('button', { name: 'Start timer' }).click();
  for (const page of [facilitator, ...members]) {
    await expect(page.locator('#timer-display')).toHaveText('00:00', { timeout: 15000 });
  }
}

async function setOwner(page, name) {
  await select(page, 'A1');
  await page.getByRole('button', { name: 'Owner' }).click();
  await page.getByLabel('Action owner').fill(name);
  await page.getByLabel('Action owner').press('Enter');
  await expect(page.getByLabel('Action owner')).toBeHidden();
}

const snapshot = (page) =>
  page.evaluate(
    (refs) =>
      refs.map((ref) => ({
        ref,
        label: window.retroBoard.label(ref),
        column: window.retroBoard.column(ref),
        links: window.retroBoard.links?.(ref) ?? null,
        owner: window.retroBoard.owner?.(ref) ?? null,
      })),
    REFS,
  );

async function writeNotes(page, ben, cat) {
  await addNote(ben, { x: 40, y: 150 }, 'Pairing worked', '#1');
  await addNote(cat, { x: 440, y: 150 }, 'Standups ran long', '#2');
  await addNote(ben, { x: 840, y: 150 }, 'Try mob sessions', '#3');
  await addNote(cat, { x: 40, y: 450 }, 'Great demos', '#4');
  for (const viewer of [page, ben, cat]) await seeNotes(viewer, 4);
}

// The facilitator tidies; Ben drags a note into Actions and names the owner.
async function tidyAndAct(page, ben) {
  await page.getByRole('button', { name: 'Tidy' }).click();
  await expect.poll(() => probe(ben, 'geometry', '#1')).toEqual(FIRST_SLOT);

  await dragTo(ben, '#3', await toClient(ben, { x: 1300, y: 700 }));
  await expect.poll(() => probe(ben, 'links', 'A1')).toEqual(['↳ from #3 "Try mob sessions"']);
  await closeEditor(ben);
  await setOwner(ben, 'Alex');
  await expect.poll(() => probe(page, 'owner', 'A1')).toBe('Owner: Alex');
}

test('a whole retro: notes, timer, tidy, action with owner, lock, remove, fresh link', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.setViewportSize(WIDE);
  const links = await facilitatorBoard(page, baseURL, 'Whole retro');
  await page.waitForFunction(() => window.retroBoard !== undefined);
  const ben = await joinWide(browser, baseURL, links.teamLink, 'Ben');
  const cat = await joinWide(browser, baseURL, links.teamLink, 'Cat');
  await ben.waitForFunction(() => window.retroBoard !== undefined);
  await cat.waitForFunction(() => window.retroBoard !== undefined);

  await writeNotes(page, ben, cat);
  await runTimer(page, [ben, cat]);
  await tidyAndAct(page, ben);

  await lockBoard(page);
  await page.getByRole('button', { name: 'Remove Cat' }).click();
  await confirmIn(page, 'Remove');
  await expect(
    cat.getByRole('heading', { name: 'You were removed from this board' }),
  ).toBeVisible();
  // WebKit cannot read the clipboard, so only Chromium can carry the fresh link to a third browser.
  if (test.info().project.name === 'ipad') return finish(page, [ben]);
  const fresh = await shareNewLink(page);
  const dee = await joinWide(browser, baseURL, fresh, 'Dee');
  await expect(teamMember(dee, 'Dee')).toContainText('Team Member');
  await dee.waitForFunction(() => window.retroBoard?.label('A1') !== undefined);

  await finish(page, [ben, dee]);
});

// Every browser ends with the same items, links and owners.
async function finish(facilitator, others) {
  const expected = await snapshot(facilitator);
  expect(expected.find((row) => row.ref === 'A1')).toMatchObject({
    column: 'actions',
    links: ['↳ from #3 "Try mob sessions"'],
    owner: 'Owner: Alex',
  });
  for (const other of others) await expect.poll(() => snapshot(other)).toEqual(expected);
}

const { test, expect } = require('@playwright/test');
const {
  teamMember,
  closeContexts,
  joinAs,
  facilitatorBoard,
  clipboard,
  confirmIn,
  menuItem,
} = require('./helpers/boards');
const { joinByLink } = require('./helpers/wsClient');

test.afterEach(closeContexts);

const stored = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
const seconds = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
const clockOf = async (page) => seconds(await page.locator('#timer-display').textContent());

test('a member sees the clock but no timer controls, Tidy or Remove', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Member view');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  await expect(ben.locator('#timer-display')).toHaveText('05:00');
  await expect(ben.getByRole('button', { name: 'Start timer' })).toBeHidden();
  await expect(ben.getByRole('button', { name: 'Tidy board' })).toBeHidden();
  await expect(ben.getByRole('button', { name: /^Remove/ })).toHaveCount(0);

  await expect(page.getByRole('button', { name: 'Start timer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tidy board' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Ben' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Ann' })).toHaveCount(0);
});

test('the facilitator starts the timer and another browser shows the same time', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Timer');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.getByRole('button', { name: 'Pause timer' })).toBeVisible();
  await expect.poll(() => clockOf(ben)).toBeLessThan(299);
  const [mine, theirs] = await Promise.all([clockOf(page), clockOf(ben)]);
  expect(Math.abs(mine - theirs)).toBeLessThanOrEqual(1);

  await page.getByRole('button', { name: 'Pause timer' }).click();
  await expect(ben.locator('#timer-display')).toHaveText(
    await page.locator('#timer-edit').textContent(),
  );
});

test('a mistyped time shows an error and sends nothing; a good one sets the clock', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Set time');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  await page.locator('#timer-edit').click();
  await page.getByLabel('Timer length, minutes and seconds').fill('0:05');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Enter a time from 0:10 to 60:00, like 5:00');

  await page.getByLabel('Timer length, minutes and seconds').fill('2:30');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(ben.locator('#timer-display')).toHaveText('02:30');
});

test('the timer error sits below the timer buttons, not between them', async ({
  page,
  baseURL,
}) => {
  await facilitatorBoard(page, baseURL, 'Timer error');
  await page.locator('#timer-edit').click();
  await page.getByLabel('Timer length, minutes and seconds').fill('0:05');
  await page.getByRole('button', { name: 'Set', exact: true }).click();

  const error = await page.getByRole('alert').boundingBox();
  const play = await page.getByRole('button', { name: 'Start timer' }).boundingBox();
  expect(error.y).toBeGreaterThanOrEqual(play.y + play.height);
});

test('a finished timer reopens at its set length, and Play with the form open runs it', async ({
  page,
  browser,
  baseURL,
}) => {
  test.slow();
  const links = await facilitatorBoard(page, baseURL, 'Timer rerun');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');
  const length = page.getByLabel('Timer length, minutes and seconds');
  await page.locator('#timer-edit').click();
  await length.fill('0:10');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.locator('#timer')).toHaveClass(/is-done/, { timeout: 15_000 });

  await page.locator('#timer-edit').click();
  await expect(length).toHaveValue('00:10');
  await length.fill('0:00');
  await page.getByRole('button', { name: 'Start timer' }).click();

  await expect(length).toBeHidden();
  await expect(page.getByRole('button', { name: 'Pause timer' })).toBeVisible();
  await expect.poll(() => clockOf(ben)).toBeGreaterThan(0);
});

test('Play with a new length typed sets it and starts', async ({ page, browser, baseURL }) => {
  const links = await facilitatorBoard(page, baseURL, 'Timer typed');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');
  await page.locator('#timer-edit').click();
  await page.getByLabel('Timer length, minutes and seconds').fill('2:00');
  await page.getByRole('button', { name: 'Start timer' }).click();

  await expect(page.getByRole('button', { name: 'Pause timer' })).toBeVisible();
  await expect.poll(() => clockOf(ben)).toBeLessThan(120);
  expect(await clockOf(ben)).toBeGreaterThan(100);
});

test('Remove closes the other browser onto the removed screen', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Remove');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  await page.getByRole('button', { name: 'Remove Ben' }).click();
  await expect(page.getByRole('dialog')).toContainText('Remove Ben?');
  await expect(page.getByRole('dialog')).toContainText(
    'Ben is disconnected and their link stops working. Their notes stay. ' +
      'Anyone with the team link can still join. Lock the board to stop that.',
  );
  await confirmIn(page, 'Remove');

  await expect(
    ben.getByRole('heading', { name: 'You were removed from this board' }),
  ).toBeVisible();
  await expect(
    ben.getByText('The facilitator removed you. Your notes stay on the board.'),
  ).toBeVisible();
  await expect(teamMember(page, 'Ben')).toHaveCount(0);
  expect(await stored(ben, `retro.token.${links.boardId}`)).toBeNull();
});

test('Regenerate drops the second facilitator back in as a member without controls', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Regenerate');
  const sam = await joinAs(browser, baseURL, links.facilitatorLink, 'Sam');
  await expect(sam.locator('#facilitator-actions')).toBeVisible();

  await (await menuItem(page, 'Regenerate facilitator link')).click();
  await confirmIn(page, 'Regenerate');

  await expect(sam.getByText('Another facilitator regenerated the facilitator link')).toBeVisible();
  await expect(teamMember(sam, 'Sam')).toContainText('Team Member');
  await expect(sam.locator('#facilitator-actions')).toBeHidden();
  await expect(sam.getByRole('button', { name: 'Start timer' })).toBeHidden();
  await expect
    .poll(async () => {
      const facil = await stored(sam, `retro.facil.${links.boardId}`);
      return [facil.facilitatorSecret, facil.teamSecret];
    })
    .toEqual([null, null]);
  await expect.poll(() => clipboard(page)).toMatch(/#f=/);
  expect(await clipboard(page)).not.toBe(links.facilitatorLink);
});

const SLOT_ONE = { x: 13, y: 72, w: 180, h: 130 };
const SLOT_TWO = { x: 207, y: 72, w: 180, h: 130 };
const probe = (page, name, ...args) =>
  page.evaluate(([fn, rest]) => window.retroBoard[fn](...rest), [name, args]);

// Two untidy notes in Keep Doing; Cat creates them, so they are #1 and #2.
async function untidyBoard(page, baseURL, boardName) {
  const links = await facilitatorBoard(page, baseURL, boardName);
  await page.waitForFunction(() => window.retroBoard !== undefined);
  const cat = await joinByLink(links.teamLink, 'Cat');
  for (const spot of [
    { x: 30, y: 300 },
    { x: 230, y: 300 },
  ]) {
    const item = await cat.create({ ...spot, w: 180, h: 130 });
    await cat.endEdit(item.id);
  }
  await page.waitForFunction(() => window.retroBoard.rect('#2'));
  return cat;
}

test('Tidy flies each note to its slot, and the open editor follows its note', async ({
  page,
  baseURL,
}) => {
  const cat = await untidyBoard(page, baseURL, 'Tidy flight');
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await probe(page, 'rect', '#2'));
      const stable = now === last;
      last = now;
      return stable;
    })
    .toBe(true);
  const box = await probe(page, 'rect', '#2');
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('.cv-editor textarea')).toBeFocused();

  // A DOM click leaves focus in the editor; a pointer click would blur and close it.
  await page.evaluate(() => document.getElementById('tidy-button').click());

  await expect.poll(() => probe(page, 'geometry', '#1')).toEqual(SLOT_ONE);
  await expect.poll(() => probe(page, 'geometry', '#2')).toEqual(SLOT_TWO);
  await expect
    .poll(async () => {
      const delta = await probe(page, 'overlayDelta');
      return delta !== null && Object.values(delta).every((d) => d < 1);
    })
    .toBe(true);
  cat.close();
});

test('Tidy staggers the flight: the second note starts after the first', async ({
  page,
  baseURL,
}) => {
  const cat = await untidyBoard(page, baseURL, 'Tidy stagger');
  await page.evaluate(() => {
    window.firstMoves = { one: null, two: null };
    const start = {};
    const tick = () => {
      for (const [key, ref] of [
        ['one', '#1'],
        ['two', '#2'],
      ]) {
        const g = window.retroBoard.geometry(ref);
        start[key] ??= g;
        if (window.firstMoves[key] === null && g.x !== start[key].x) {
          window.firstMoves[key] = performance.now();
        }
      }
      requestAnimationFrame(tick);
    };
    tick();
  });
  await page.getByRole('button', { name: 'Tidy board' }).click();
  await expect.poll(() => probe(page, 'geometry', '#2')).toEqual(SLOT_TWO);
  const moves = await page.evaluate(() => window.firstMoves);
  expect(moves.two - moves.one).toBeGreaterThanOrEqual(15);
  cat.close();
});

test('under reduced motion Tidy puts notes on their slots at once', async ({ page, baseURL }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const cat = await untidyBoard(page, baseURL, 'Tidy reduced');
  await page.getByRole('button', { name: 'Tidy board' }).click();
  await expect.poll(() => probe(page, 'geometry', '#2'), { timeout: 400 }).toEqual(SLOT_TWO);
  expect(await probe(page, 'geometry', '#1')).toEqual(SLOT_ONE);
  cat.close();
});

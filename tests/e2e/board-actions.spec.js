const { test, expect } = require('@playwright/test');
const { createBoard, joinWithName } = require('./helpers/boards');
const { joinByLink } = require('./helpers/wsClient');

// David (page) created the board; Cat writes the notes over a socket.
const NOTES = [
  { x: 40, y: 100, text: 'Pairing worked' },
  { x: 40, y: 300, text: 'Standups ran long' },
  { x: 440, y: 100, text: 'Flaky deploys' },
];

const opened = [];
test.afterEach(async () => {
  for (const close of opened.splice(0)) await close();
});

const probe = (page, name, ...args) =>
  page.evaluate(([fn, rest]) => window.retroBoard[fn](...rest), [name, args]);

async function seededBoard(page, boardName, notes = NOTES) {
  const links = await createBoard(page, { boardName, yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
  const cat = await joinByLink(links.teamLink, 'Cat');
  opened.push(() => cat.close());
  const items = [];
  for (const { text, ...at } of notes) {
    const item = await cat.create({ w: 180, h: 130, ...at });
    await cat.save(item.id, item.version, text);
    items.push(item);
  }
  await page.waitForFunction((r) => window.retroBoard.label(r) !== '', `#${notes.length}`);
  return { links, cat, items };
}

async function centreOf(page, ref) {
  const box = await probe(page, 'rect', ref);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function toClient(page, point) {
  const box = await page.locator('#board-stage').boundingBox();
  const { scale, x, y } = await probe(page, 'view');
  return { x: box.x + point.x * scale - x, y: box.y + point.y * scale - y };
}

async function dragTo(page, ref, target) {
  const from = await centreOf(page, ref);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 20, { steps: 5 });
  await expect.poll(() => probe(page, 'holder', ref)).not.toBeNull();
  await page.mouse.move(target.x, target.y, { steps: 10 });
  await page.mouse.up();
}

async function select(page, ref) {
  const at = await centreOf(page, ref);
  await page.mouse.click(at.x, at.y);
}

async function closeEditor(page) {
  await expect(page.getByLabel('Note text')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Note text')).toBeHidden();
}

test('a note dragged into Actions goes back and makes a linked action; a drop on it links', async ({
  page,
}) => {
  await seededBoard(page, 'Drag into actions');
  const before = await probe(page, 'geometry', '#1');

  await dragTo(page, '#1', await toClient(page, { x: 1300, y: 700 }));
  await expect.poll(() => probe(page, 'links', 'A1')).toEqual(['↳ from #1 "Pairing worked"']);
  await expect.poll(() => probe(page, 'geometry', '#1')).toEqual(before);
  await closeEditor(page);

  await dragTo(page, '#2', await centreOf(page, 'A1'));
  await expect
    .poll(() => probe(page, 'links', 'A1'))
    .toEqual(['↳ from #1 "Pairing worked"', '↳ from #2 "Standups ran long"']);
  expect(await probe(page, 'column', '#2')).toBe('keep');
});

test('Create action opens the editor on the new action, and its owner reaches the team', async ({
  page,
  browser,
}) => {
  const { links } = await seededBoard(page, 'Create action');
  const context = await browser.newContext();
  opened.push(() => context.close());
  const bea = await context.newPage();
  await joinWithName(bea, links.teamLink, 'Bea');
  await bea.waitForFunction(() => window.retroBoard?.rect('#3'));

  await select(page, '#3');
  await page.getByRole('button', { name: 'Create action' }).click();
  await expect(page.getByLabel('Note text')).toBeFocused();
  await page.keyboard.type('Fix the pipeline');
  await page.keyboard.press('Escape');
  await expect.poll(() => probe(bea, 'label', 'A1')).toBe('Fix the pipeline');
  expect(await probe(bea, 'links', 'A1')).toEqual(['↳ from #3 "Flaky deploys"']);

  await select(page, 'A1');
  await page.getByRole('button', { name: 'Owner' }).click();
  await page.getByLabel('Action owner').fill('Alex');
  await page.getByLabel('Action owner').press('Enter');
  await expect.poll(() => probe(bea, 'owner', 'A1')).toBe('Owner: Alex');
  await expect(page.getByLabel('Action owner')).toBeHidden();
});

test('a deleted source shows as deleted, and a link line brings its source into view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1800, height: 1000 });
  const far = { x: 40, y: 2200, text: 'Far below' };
  const { cat, items } = await seededBoard(page, 'Link lines', [NOTES[0], far]);
  for (const item of items) {
    const created = await cat.request({ type: 'create_action', noteId: item.id }, 'item_created');
    await cat.endEdit(created.item.id);
  }
  await expect.poll(() => probe(page, 'links', 'A2')).toEqual(['↳ from #2 "Far below"']);

  await cat.request({ type: 'delete', itemId: items[0].id }, 'item_deleted');
  await expect.poll(() => probe(page, 'links', 'A1')).toEqual(['↳ from #1 (deleted)']);

  const stage = await page.locator('#board-stage').boundingBox();
  expect((await probe(page, 'rect', '#2')).y).toBeGreaterThan(stage.y + stage.height);
  const line = await probe(page, 'linkAt', 'A2', 0);
  await page.mouse.click(line.x, line.y);
  await expect
    .poll(async () => {
      const box = await probe(page, 'rect', '#2');
      return box.y >= stage.y && box.y + box.height <= stage.y + stage.height;
    })
    .toBe(true);
});

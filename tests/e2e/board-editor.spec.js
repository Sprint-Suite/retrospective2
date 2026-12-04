const { test, expect } = require('@playwright/test');
const { createBoard, joinWithName } = require('./helpers/boards');
const { joinByLink } = require('./helpers/wsClient');

// A (page) is the board's creator, so a facilitator, and edits a note Cat seeded.
const NOTE = { x: 720, y: 200, w: 180, h: 130 };
const REF = '#1';
const PHRASE = '今日はいい天気';
const WHEEL_ZOOM_RATE = 0.002;

const opened = [];
test.afterEach(async () => {
  for (const close of opened.splice(0)) await close();
});

const probe = (page, name, ...args) =>
  page.evaluate(([fn, rest]) => window.retroBoard[fn](...rest), [name, args]);
const editorArea = (page) => page.locator('.cv-editor textarea');

async function seededBoard(page, boardName) {
  const links = await createBoard(page, { boardName, yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
  const cat = await joinByLink(links.teamLink, 'Cat');
  opened.push(() => cat.close());
  const item = await cat.create(NOTE);
  await cat.endEdit(item.id);
  await page.waitForFunction((r) => window.retroBoard.rect(r), REF);
  return links;
}

async function watcher(browser, links) {
  const context = await browser.newContext();
  opened.push(() => context.close());
  const guest = await context.newPage();
  await joinWithName(guest, links.teamLink, 'Bea');
  await guest.waitForFunction((r) => window.retroBoard?.rect(r), REF);
  return guest;
}

// The view animates after a zoom, so click once the note has stopped moving.
async function restingRect(page) {
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await probe(page, 'rect', REF));
      const stable = now === last;
      last = now;
      return stable;
    })
    .toBe(true);
  return probe(page, 'rect', REF);
}

async function openEditor(page) {
  const box = await restingRect(page);
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(editorArea(page)).toBeFocused();
}

async function expectAligned(page) {
  const delta = await probe(page, 'overlayDelta');
  for (const key of ['dx', 'dy', 'dw', 'dh']) expect(delta[key]).toBeLessThanOrEqual(1);
}

// Ctrl+wheel over the note keeps it under the pointer while zooming from fit width.
async function zoomOverNote(page, zoom) {
  await page.keyboard.press('Control+0');
  await expect.poll(async () => (await probe(page, 'view')).zoom).toBe(1);
  const box = await probe(page, 'rect', REF);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -Math.log(zoom) / WHEEL_ZOOM_RATE);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await probe(page, 'view')).zoom).toBeCloseTo(zoom, 2);
}

test('the overlay sits within 1 px of the painted text at 50, 100 and 200 % and after a zoom', async ({
  page,
}) => {
  await seededBoard(page, 'Editor alignment');
  for (const zoom of [0.5, 1, 2]) {
    await zoomOverNote(page, zoom);
    await openEditor(page);
    await expectAligned(page);
    await page.keyboard.press('Escape');
    await expect(editorArea(page)).toHaveCount(0);
  }
  await zoomOverNote(page, 1);
  await openEditor(page);
  await page.keyboard.press('Control+=');
  expect((await probe(page, 'view')).zoom).toBeCloseTo(1.2, 5);
  await expectAligned(page);
});

test('Ctrl+Enter makes the editor read-only at once and the saved text reaches B', async ({
  page,
  browser,
}) => {
  const links = await seededBoard(page, 'Editor save');
  const guest = await watcher(browser, links);
  await openEditor(page);
  await page.keyboard.type('Ship it');
  // One task: the key handler runs and readOnly is read before any reply can arrive.
  const readOnly = await page.evaluate(() => {
    const area = document.querySelector('.cv-editor textarea');
    const init = { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true };
    area.dispatchEvent(new KeyboardEvent('keydown', init));
    return area.readOnly;
  });
  expect(readOnly).toBe(true);
  await expect.poll(() => probe(guest, 'label', REF)).toBe('Ship it');
  await expect(editorArea(page)).toHaveCount(0);
  expect(await probe(page, 'label', REF)).toBe('Ship it');
});

test('Esc while editing saves, closes the editor and leaves the zoom alone', async ({ page }) => {
  await seededBoard(page, 'Editor escape');
  await page.keyboard.press('Control+=');
  await openEditor(page);
  await page.keyboard.type('Keep pairing');
  await page.keyboard.press('Escape');
  await expect(editorArea(page)).toHaveCount(0);
  await expect.poll(() => probe(page, 'label', REF)).toBe('Keep pairing');
  expect((await probe(page, 'view')).zoom).toBeCloseTo(1.2, 5);
});

test('Enter and Esc mid-composition leave the editor open and the phrase intact', async ({
  page,
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'The IME is driven over CDP, which only Chromium has');
  const links = await seededBoard(page, 'Editor IME');
  const guest = await watcher(browser, links);
  await openEditor(page);
  const cdp = await page.context().newCDPSession(page);
  for (const text of ['き', 'きょう', '今日']) {
    await cdp.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  }
  // An IME consumes keys mid-composition: a raw key-down, with no character to insert.
  for (const key of ['Enter', 'Escape']) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key });
  }
  await expect(editorArea(page)).toBeFocused();
  await cdp.send('Input.insertText', { text: PHRASE });
  await expect(editorArea(page)).toHaveValue(PHRASE);
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => probe(guest, 'label', REF)).toBe(PHRASE);
});

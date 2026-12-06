const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { closeContexts, joinAs, facilitatorBoard } = require('./helpers/boards');
const { probe, toClient } = require('./helpers/canvas');

test.afterEach(closeContexts);

const HEADER = 'Type,#,Column,Text,Author,Owner,Linked notes,Created';

async function exportItem(page, name) {
  await page.getByRole('button', { name: 'Board options' }).click();
  return page.getByRole('menuitem', { name, exact: true });
}

const clipboardHtml = (page) =>
  page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    if (!item?.types.includes('text/html')) return '';
    return (await item.getType('text/html')).text();
  });

test('the facilitator sees the export items; a member does not', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Export view');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  await expect(await exportItem(page, 'Download CSV')).toBeVisible();
  await expect(ben.getByRole('button', { name: 'Board options' })).toBeHidden();
});

test('Download CSV saves <slug>-<date>.csv starting with the header row', async ({
  page,
  baseURL,
}) => {
  await facilitatorBoard(page, baseURL, 'Sprint Export!');
  const item = await exportItem(page, 'Download CSV');
  const [download] = await Promise.all([page.waitForEvent('download'), item.click()]);

  expect(download.suggestedFilename()).toMatch(/^sprint-export-\d{4}-\d{2}-\d{2}\.csv$/);
  const body = fs.readFileSync(await download.path(), 'utf8');
  expect(body.replace(/^\uFEFF/, '').split('\r\n')[0]).toBe(HEADER);
});

async function addNote(page, text) {
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  // Clear of the Add to menu, which opens over the top-left of the board.
  const point = await toClient(page, { x: 500, y: 150 });
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('.cv-editor textarea')).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => probe(page, 'label', '#1')).toBe(text);
}

test('Copy for Confluence puts the notes on the clipboard as HTML', async ({ page, baseURL }) => {
  await facilitatorBoard(page, baseURL, 'Confluence copy');
  await addNote(page, 'Pairing worked');
  await (await exportItem(page, 'Copy for Confluence')).click();

  await expect.poll(() => clipboardHtml(page)).toContain('<td>Pairing worked</td>');
  expect(await clipboardHtml(page)).toContain('Confluence copy');
});

test('a refused clipboard write opens the copy dialog with the table', async ({
  page,
  baseURL,
}) => {
  await facilitatorBoard(page, baseURL, 'Fallback copy');
  await page.evaluate(() => {
    navigator.clipboard.write = () => Promise.reject(new Error('denied'));
  });
  await (await exportItem(page, 'Copy for Confluence')).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Select all and copy');
  await expect(dialog.locator('[contenteditable="true"] table').first()).toBeVisible();
});

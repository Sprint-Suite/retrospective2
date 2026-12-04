const { expect } = require('@playwright/test');

const probe = (page, name, ...args) =>
  page.evaluate(([fn, rest]) => window.retroBoard[fn](...rest), [name, args]);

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

module.exports = { probe, centreOf, toClient, dragTo, select, closeEditor };

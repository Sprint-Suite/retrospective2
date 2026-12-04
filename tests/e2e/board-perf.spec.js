const { test, expect } = require('@playwright/test');
const { createBoard } = require('./helpers/boards');
const { seedBoard } = require('./helpers/seed');

const NOTES = 300;
const DRAGGERS = 10;
const SAMPLE_MS = 3000;
const MOVE_EVERY_MS = 16;
const MIN_FPS = 55;
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
];

test.skip(!process.env.PERF, 'Set PERF=1 to run the performance gate');
// Tracing's screenshots would cost frames.
test.use({ trace: 'off' });

// Counts animation frames in the page for the sample window.
const countFrames = (page) =>
  page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        let frames = 0;
        const start = performance.now();
        const tick = (now) => {
          frames += 1;
          if (now - start < ms) requestAnimationFrame(tick);
          else resolve((frames * 1000) / (now - start));
        };
        requestAnimationFrame(tick);
      }),
    SAMPLE_MS,
  );

const HELD_CHECK_TICK = 30;
const expectHeld = async (page) =>
  expect(await page.evaluate(() => window.retroBoard.holder('#1'))).not.toBeNull();

async function dragInCircles(page, from) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const end = Date.now() + SAMPLE_MS + 200;
  for (let tick = 0; Date.now() < end; tick += 1) {
    const angle = tick / 4;
    await page.mouse.move(from.x + 60 * Math.cos(angle), from.y + 40 * Math.sin(angle));
    await page.waitForTimeout(MOVE_EVERY_MS);
    if (tick === HELD_CHECK_TICK) await expectHeld(page);
  }
  await page.mouse.up();
}

const WATCHED = 2;
const SAMPLE_EVERY_MS = 250;
const MIN_TRAVEL_PX = 1;

// Every seeded dragger holds its note, and the note is painted inside the viewport.
async function expectRemoteLoad(page, refs, size) {
  for (const ref of refs) {
    await page.waitForFunction((r) => window.retroBoard.holder(r) !== null, ref);
    const box = await page.evaluate((r) => window.retroBoard.rect(r), ref);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height);
  }
}

// True when each watched note's painted position travels during the sample window.
async function sampleMovement(page, refs) {
  const seen = refs.map(() => ({ x: [], y: [] }));
  const end = Date.now() + SAMPLE_MS;
  while (Date.now() < end) {
    for (const [index, ref] of refs.entries()) {
      const box = await page.evaluate((r) => window.retroBoard.rect(r), ref);
      seen[index].x.push(box.x);
      seen[index].y.push(box.y);
    }
    await page.waitForTimeout(SAMPLE_EVERY_MS);
  }
  const travel = (values) => Math.max(...values) - Math.min(...values);
  return seen.every(({ x, y }) => travel(x) + travel(y) > MIN_TRAVEL_PX);
}

async function openPerfBoard(page) {
  const links = await createBoard(page, { boardName: 'Perf', yourName: 'David' });
  await page.getByRole('link', { name: 'Open board' }).click();
  await page.waitForFunction(() => window.retroBoard !== undefined);
  return links;
}

// The left edge of note #1, which no later note covers.
async function gripOfFirstNote(page) {
  const box = await page.evaluate(() => window.retroBoard.rect('#1'));
  const { scale } = await page.evaluate(() => window.retroBoard.view());
  return { x: box.x + 15 * scale, y: box.y + box.height / 2 };
}

for (const size of SIZES) {
  test(`dragging a note among ${NOTES} notes and ${DRAGGERS} remote draggers holds ${MIN_FPS} fps at ${size.width}x${size.height}`, async ({
    page,
    browserName,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    const links = await openPerfBoard(page);
    const seed = await seedBoard(links.teamLink, { notes: NOTES, draggers: DRAGGERS });
    try {
      await page.waitForFunction((ref) => window.retroBoard.rect(ref), `#${NOTES}`);
      await expectRemoteLoad(page, seed.held, size);
      const grip = await gripOfFirstNote(page);
      const [fps, moved] = await Promise.all([
        countFrames(page),
        sampleMovement(page, seed.held.slice(0, WATCHED)),
        dragInCircles(page, grip),
      ]);
      expect(moved, 'remote draggers moved during the count').toBe(true);
      console.log(`fps ${browserName} ${size.width}x${size.height}: ${fps.toFixed(1)}`);
      expect(fps).toBeGreaterThanOrEqual(MIN_FPS);
    } finally {
      await seed.stop();
    }
  });
}

const { joinByLink } = require('./wsClient');

const CREATE_RATE = 50;
const DRAG_HZ = 15;
const COLUMNS = 4;
const PER_ROW = 5;
const ORIGIN = { x: 12, y: 80 };
const CELL = { w: 44, h: 134 };
const ORBIT = { x: 40, y: 20 };

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function gridSpot(index) {
  const column = index % COLUMNS;
  const row = Math.floor(index / COLUMNS);
  return {
    x: ORIGIN.x + column * 400 + (row % PER_ROW) * CELL.w,
    y: ORIGIN.y + Math.floor(row / PER_ROW) * CELL.h,
    w: 180,
    h: 130,
  };
}

// Creates notes in a grid, pacing the messages so one socket stays under its rate limit.
async function createNotes(client, count) {
  const items = [];
  for (let index = 0; index < count; index += 1) {
    const item = await client.create(gridSpot(index));
    await client.endEdit(item.id);
    items.push(item);
    await wait(2000 / CREATE_RATE);
  }
  return items;
}

async function dragLoop(client, item, state) {
  await client.hold(item.id);
  const start = { x: item.x, y: item.y, w: item.w, h: item.h };
  for (let tick = 0; !state.stopped; tick += 1) {
    const angle = tick / DRAG_HZ;
    client.drag(item.id, {
      ...start,
      x: Math.round(start.x + ORBIT.x * Math.sin(angle)),
      y: Math.round(start.y + ORBIT.y * Math.cos(angle)),
    });
    await wait(1000 / DRAG_HZ);
  }
}

// Draggers hold notes near the top of the board (every DRAG_STRIDE-th, skipping #1, which
// the page under test drags itself) so they are on screen at fit width.
const DRAG_STRIDE = 5;
const dragTargets = (items, draggers) => {
  const needed = 1 + (draggers - 1) * DRAG_STRIDE + 1;
  if (items.length < needed) {
    throw new Error(`seedBoard: ${draggers} draggers need at least ${needed} notes`);
  }
  return Array.from({ length: draggers }, (_, index) => items[1 + index * DRAG_STRIDE]);
};

// Joins as Seed 1..n, creates `notes` notes, then has `draggers` participants each
// hold one note and drag it at 15 Hz until stop(). `held` lists the refs being dragged.
// A dragger that fails is reported by stop().
async function seedBoard(teamLink, { notes, draggers }) {
  const clients = [];
  for (let index = 0; index < Math.max(draggers, 1); index += 1) {
    clients.push(await joinByLink(teamLink, `Seed ${index + 1}`));
  }
  const items = await createNotes(clients[0], notes);
  const targets = dragTargets(items, draggers);
  const state = { stopped: false, failures: [] };
  const loops = targets.map((item, index) =>
    dragLoop(clients[index], item, state).catch((error) => state.failures.push(error)),
  );
  return {
    held: targets.map((item) => `#${item.number}`),
    async stop() {
      state.stopped = true;
      await Promise.all(loops);
      for (const client of clients) client.close();
      if (state.failures.length > 0) throw state.failures[0];
    },
  };
}

module.exports = { seedBoard };

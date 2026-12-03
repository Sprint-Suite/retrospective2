'use strict';

const PALETTE = [
  '#ffd166',
  '#ef8f8f',
  '#8fd3a6',
  '#8fc1ef',
  '#c9a7ef',
  '#f5b17b',
  '#7fd6d6',
  '#e8a7d0',
  '#c8dc7a',
  '#a9b8f0',
  '#f2c6a0',
  '#9ad9c0',
  '#f0dc82',
  '#d4b0b0',
  '#8fb8d9',
  '#bfc7cf',
];

function pickColour(usedColours) {
  const counts = new Map(PALETTE.map((c) => [c, 0]));
  for (const c of usedColours) {
    if (counts.has(c)) counts.set(c, counts.get(c) + 1);
  }
  let best = PALETTE[0];
  for (const c of PALETTE) {
    if (counts.get(c) < counts.get(best)) best = c;
  }
  return best;
}

module.exports = { PALETTE, pickColour };

// Note styling and labels. Pure: shared by the canvas and the editor overlay.
const BASE_FONT = 18;
const STANDARD = { w: 180, h: 130 };
const INSET = 10;

export const fontFor = ({ w, h }) => BASE_FONT * Math.min(w / STANDARD.w, h / STANDARD.h);

export const textBox = ({ x, y, w, h }) => ({
  x: x + INSET,
  y: y + INSET,
  width: w - 2 * INSET,
  height: h - 2 * INSET,
});

// Mixes a #rrggbb colour toward black by amount (0 to 1).
export function shade(hex, amount) {
  const channels = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `#${channels
    .map((c) =>
      Math.round(c * (1 - amount))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

export const refOf = (item) => (item.kind === 'action' ? `A${item.number}` : `#${item.number}`);

export function labelFor(state, item) {
  const holder = state.edits[item.id];
  if (item.text === '' && holder !== undefined && holder !== state.me) {
    const name = state.team.find((member) => member.id === holder)?.name ?? 'Someone';
    return { text: `${name} is writing…`, writing: true };
  }
  return { text: item.text, writing: false };
}

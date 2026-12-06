// The zoom shown beside the zoom buttons; 100% is the board fitted to the width.
export function zoomLabel(zoom) {
  return `${Math.round(zoom * 100)}%`;
}

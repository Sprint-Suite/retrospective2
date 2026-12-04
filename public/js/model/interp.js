// Exponential smoothing toward a target geometry, one field at a time.
const SNAP = 0.5;

export function approach(current, target, dtMs, tauMs = 60) {
  if (tauMs <= 0) return { ...target };
  const k = 1 - Math.exp(-dtMs / tauMs);
  const next = {};
  for (const key of Object.keys(target)) {
    const value = current[key] + (target[key] - current[key]) * k;
    next[key] = Math.abs(target[key] - value) < SNAP ? target[key] : value;
  }
  return next;
}

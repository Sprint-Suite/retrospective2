// The shared countdown as this browser shows it. `offset` is serverNow − Date.now() at the
// last board update, so `now + offset` is the server's clock.
const MIN_MS = 10_000;
const MAX_MS = 3_600_000;
const CLOCK = /^(\d{1,2}):([0-5]\d)$/;

export function remainingMs(timer, now, offset) {
  if (timer.state === 'running') return timer.endsAt - (now + offset);
  if (timer.state === 'paused') return timer.remainingMs;
  return timer.durationMs;
}

const pad = (n) => String(n).padStart(2, '0');

// Whole seconds round up, so a count from 05:00 shows 05:00 until a full second has gone.
export function formatClock(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}

export function timerPhase(timer, now, offset) {
  if (timer.state !== 'running') return timer.state;
  return remainingMs(timer, now, offset) > 0 ? 'running' : 'done';
}

export const shouldChime = (prevPhase, nextPhase) =>
  prevPhase === 'running' && nextPhase === 'done';

// A typed duration in ms, or null unless it is M:SS or MM:SS from 0:10 to 60:00.
export function parseClock(text) {
  const match = CLOCK.exec(text.trim());
  if (!match) return null;
  const ms = (Number(match[1]) * 60 + Number(match[2])) * 1000;
  return ms >= MIN_MS && ms <= MAX_MS ? ms : null;
}

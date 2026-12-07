'use strict';

const LIMITS = {
  maxPayload: 16 * 1024,
  helloTimeoutMs: 5000,
  terminateFallbackMs: 1000,
  unauthPerAddress: 20,
  unauthGlobal: 500,
  messagesPerSecond: 80,
  dragsPerSecond: 30,
  holdLeaseMs: 10 * 1000,
  editLeaseMs: 30 * 1000,
  leaseExpiryIntervalMs: 1000,
  socketsPerParticipant: 3,
  connectedPerBoard: 30,
  sweepIntervalMs: 15 * 60 * 1000,
  heartbeatIntervalMs: 30 * 1000,
  maxBufferedBytes: 4 * 1024 * 1024,
};

// Read through the module object, so a test can lower it.
const EXPORT_MAX_BYTES = 3 * 1024 * 1024;

// Counts sockets that have not yet been welcomed. admit returns a release
// function (safe to call more than once), or null when a cap is reached.
function createUnauthGate({
  perAddress = LIMITS.unauthPerAddress,
  global = LIMITS.unauthGlobal,
} = {}) {
  const byKey = new Map();
  let total = 0;

  function admit(key) {
    const held = byKey.get(key) ?? 0;
    if (total >= global || held >= perAddress) return null;
    byKey.set(key, held + 1);
    total += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      total -= 1;
      const left = byKey.get(key) - 1;
      if (left > 0) byKey.set(key, left);
      else byKey.delete(key);
    };
  }

  return { admit, size: () => total };
}

// One-second windows counted from the first message. Excess in one window is
// dropped; excess in two consecutive windows asks for the socket to close.
// Monotonic by default: a wall-clock step back would stretch a window.
function createMessageRate({ perSecond, now = () => performance.now() }) {
  let origin = null;
  let window = -1;
  let count = 0;
  let lastExcess = -2;

  function hit() {
    const t = now();
    origin ??= t;
    const current = Math.floor((t - origin) / 1000);
    if (current !== window) {
      window = current;
      count = 0;
    }
    count += 1;
    if (count <= perSecond) return 'ok';
    if (lastExcess === current - 1) return 'close';
    lastExcess = current;
    return 'drop';
  }

  return { hit };
}

module.exports = { LIMITS, EXPORT_MAX_BYTES, createUnauthGate, createMessageRate };

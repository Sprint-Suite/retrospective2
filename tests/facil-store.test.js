'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const T1 = 'T'.repeat(43);
const F1 = 'F'.repeat(43);
const GEN1 = { team: 1, facilitator: 1 };
const LOCKED = { type: 'secrets', teamSecret: null, linkGen: { team: 2, facilitator: 1 } };

let links;
let createFacilStore;
test.before(async () => {
  links = await import('../public/js/model/links.js');
  ({ createFacilStore } = await import('../public/js/facil-store.js'));
});

const proven = () => ({
  teamSecret: T1,
  teamGen: 1,
  teamSeen: 1,
  facilitatorSecret: F1,
  facilitatorGen: 1,
  facilitatorSeen: 1,
});

// One exclusive lock, granted in request order, as navigator.locks does.
function fifoLocks() {
  let chain = Promise.resolve();
  return {
    request(_name, _options, callback) {
      const run = chain.then(() => callback());
      chain = run.catch(() => undefined);
      return run;
    },
  };
}

function storeOn(shared, locks, pause = () => undefined) {
  return createFacilStore({
    locks,
    name: 'retro.facil.b',
    load: () => shared.value,
    save: (facil) => {
      shared.value = facil;
    },
    pause,
  });
}

function held() {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  return { gate, release };
}

test('a tab held between read and write makes the other wait; the watermark never falls', async () => {
  const shared = { value: proven() };
  const locks = fifoLocks();
  const hold = held();
  const tabB = storeOn(shared, locks, () => hold.gate);
  const tabA = storeOn(shared, locks);
  const seen = [];
  const bDone = tabB.update((f) => links.observe(f, GEN1)).then(() => seen.push('B'));
  const aDone = tabA.update((f) => links.applySecrets(f, LOCKED)).then(() => seen.push('A'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(shared.value.teamSeen, 1);
  assert.deepEqual(seen, []);
  hold.release();
  await Promise.all([bDone, aDone]);
  assert.deepEqual(seen, ['B', 'A']);
  assert.equal(shared.value.teamSeen, 2);
  assert.equal(shared.value.teamSecret, null);
});

test('a write never lowers a stored watermark', async () => {
  const shared = { value: { ...proven(), teamSeen: 3, teamGen: null, teamSecret: null } };
  const store = storeOn(shared, fifoLocks());
  await store.update((f) => ({ ...f, teamSeen: 1, teamSecret: T1, teamGen: 1 }));
  assert.equal(shared.value.teamSeen, 3);
  assert.equal(shared.value.teamSecret, null);
});

test('one tab applies its changes in call order even when locks are granted out of order', async () => {
  const delays = [30, 1, 1];
  const outOfOrder = {
    request: (_n, _o, callback) =>
      new Promise((resolve) => setTimeout(resolve, delays.shift())).then(callback),
  };
  const shared = { value: proven() };
  const store = storeOn(shared, outOfOrder);
  const applied = [];
  const mark = (label) => (f) => {
    applied.push(label);
    return f;
  };
  await Promise.all(['first', 'second', 'third'].map((label) => store.update(mark(label))));
  assert.deepEqual(applied, ['first', 'second', 'third']);
});

test('without Web Locks there is no store and no link control shows', () => {
  assert.equal(storeOn({ value: null }, undefined), null);
  const usable = { team: true, facilitator: true };
  assert.deepEqual(links.linkControls({ supported: false, locked: true, usable }), {
    invite: false,
    share: false,
    issue: false,
    copyFacilitator: false,
  });
  assert.deepEqual(links.linkControls({ supported: true, locked: true, usable }), {
    invite: true,
    share: false,
    issue: true,
    copyFacilitator: true,
  });
});

test('clearing keeps the watermarks, so an older secrets event recreates nothing', () => {
  const tomb = links.clearSecrets(links.applySecrets(proven(), LOCKED));
  assert.equal(links.hasSecrets(tomb), false);
  assert.equal(tomb.teamSeen, 2);
  const older = { type: 'secrets', teamSecret: T1, linkGen: GEN1 };
  const after = links.applySecrets(tomb, older);
  assert.equal(after.teamSecret, null);
  assert.equal(links.hasSecrets(after), false);
});

test('a copy needs the gen at the stored watermark and at the tabs latest board', () => {
  assert.deepEqual(links.copyable(proven(), GEN1), { team: true, facilitator: true });
  assert.deepEqual(links.copyable(proven(), { team: 2, facilitator: 1 }), {
    team: false,
    facilitator: true,
  });
  assert.equal(links.copyable({ ...proven(), teamSeen: 2 }, GEN1).team, false);
  assert.deepEqual(links.copyable(null, GEN1), { team: false, facilitator: false });
});

test('a share names the newest team generation, even with nothing stored', () => {
  assert.equal(links.shareGen(null, { team: 2, facilitator: 1 }), 2);
  assert.equal(links.shareGen({ teamSeen: 3 }, { team: 2 }), 3);
  assert.equal(links.shareGen(null, null), 1);
});

const AT3 = { type: 'secrets', teamSecret: T1, linkGen: { team: 3, facilitator: 1 } };
const lockedAt3 = () => ({ ...proven(), teamSecret: null, teamGen: null, teamSeen: 3 });

test('an equal-generation secrets event captured before a clear is rejected after it', async () => {
  const shared = { value: lockedAt3() };
  const locks = fifoLocks();
  const hold = held();
  const tabA = storeOn(shared, locks, () => hold.gate);
  const tabB = storeOn(shared, locks);
  tabA.allow();
  tabB.allow();
  const cleared = tabA.clear();
  const captured = tabB.epoch();
  const applied = tabB.updateSecrets(captured, (f) => links.applySecrets(f, AT3));
  hold.release();
  await Promise.all([cleared, applied]);
  assert.equal(links.hasSecrets(shared.value), false);
  assert.equal(shared.value.epoch, 1);
  assert.equal(shared.value.teamSeen, 3);
});

test('a links_checked reply captured in the old epoch is not applied after a clear', async () => {
  const shared = { value: { ...lockedAt3(), teamSecret: T1 } };
  const store = storeOn(shared, fifoLocks());
  store.allow();
  const captured = store.epoch();
  await storeOn(shared, fifoLocks()).clear();
  let calls = 0;
  const reply = { team: true, facilitator: null, linkGen: { team: 3, facilitator: 1 } };
  await store.updateSecrets(captured, (f) => {
    calls += 1;
    return links.applyChecked(f, { teamSecret: T1 }, reply);
  });
  assert.equal(calls, 0);
  assert.equal(links.hasSecrets(shared.value), false);
});

test('after a clear only a new facilitator welcome lets a fresh secrets event be stored', async () => {
  const shared = { value: lockedAt3() };
  const store = storeOn(shared, fifoLocks());
  store.allow();
  await store.clear();
  await store.updateSecrets(store.epoch(), (f) => links.applySecrets(f, AT3));
  assert.equal(shared.value.teamSecret, null);
  store.allow();
  await store.updateSecrets(store.epoch(), (f) => links.applySecrets(f, AT3));
  assert.equal(shared.value.teamSecret, T1);
  assert.equal(shared.value.teamGen, 3);
});

test('clearing with nothing stored leaves a tombstone, so an epoch-0 secrets event is rejected', async () => {
  const shared = { value: null };
  const store = storeOn(shared, fifoLocks());
  store.allow();
  const captured = store.epoch();
  await storeOn(shared, fifoLocks()).clear();
  await store.updateSecrets(captured, (f) => links.applySecrets(f, AT3));
  assert.equal(shared.value.epoch, 1);
  assert.equal(links.hasSecrets(shared.value), false);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const T1 = 'T'.repeat(43);
const T2 = 'U'.repeat(43);
const F1 = 'F'.repeat(43);
const F2 = 'G'.repeat(43);
const facil = (over = {}) => ({
  teamSecret: T1,
  teamGen: 1,
  facilitatorSecret: F1,
  facilitatorGen: 1,
  expiresAt: 99,
  ...over,
});
const GEN = { team: 1, facilitator: 1 };

let links;
let session;
test.before(async () => {
  links = await import('../public/js/model/links.js');
  session = await import('../public/js/session.js');
});

function atUrl(hash) {
  globalThis.location = {
    hash,
    href: `http://x/b/id${hash}`,
    pathname: '/b/id',
    search: '',
    origin: 'http://x',
  };
  globalThis.history = { state: null, replaceState() {} };
}

test('readAndStripFragment accepts a facilitator secret with no team secret', () => {
  atUrl(`#f=${F1}`);
  assert.deepEqual(session.readAndStripFragment(), { facilitatorSecret: F1 });
  atUrl(`#f=${F1}&t=${T1}`);
  assert.deepEqual(session.readAndStripFragment(), { teamSecret: T1, facilitatorSecret: F1 });
  atUrl('#f=short');
  assert.deepEqual(session.readAndStripFragment(), { malformed: true });
  atUrl('#x=1');
  assert.deepEqual(session.readAndStripFragment(), { malformed: true });
});

test('facilitatorLink carries t only when given a team secret', () => {
  atUrl('');
  assert.equal(session.facilitatorLink('id', F1, T1), `http://x/b/id#f=${F1}&t=${T1}`);
  assert.equal(session.facilitatorLink('id', F1, null), `http://x/b/id#f=${F1}`);
});

test('a legacy facil with no gens survives a newer board and needs a check', () => {
  const legacy = links.normalise({ teamSecret: T1, facilitatorSecret: F1, expiresAt: 9 });
  assert.equal(legacy.teamGen, null);
  assert.equal(legacy.teamSeen, 0);
  const kept = links.observe(legacy, { team: 5, facilitator: 7 });
  assert.equal(kept.teamSecret, T1);
  assert.equal(kept.facilitatorSecret, F1);
  assert.deepEqual(links.unchecked(kept), { teamSecret: T1, facilitatorSecret: F1 });
  assert.equal(links.unchecked(facil()), null);
  assert.deepEqual([kept.teamSeen, kept.facilitatorSeen], [5, 7]);
});

test('a known stale gen is dropped and the other secret kept', () => {
  const next = links.observe(facil(), { team: 2, facilitator: 1 });
  assert.equal(next.teamSecret, null);
  assert.equal(next.teamGen, null);
  assert.equal(next.facilitatorSecret, F1);
  assert.equal(next.facilitatorGen, 1);
  const same = links.observe(facil(), GEN);
  assert.deepEqual(same, { ...facil(), teamSeen: 1, facilitatorSeen: 1 });
});

test('a true check stores the gen; a false check drops the secret', () => {
  const sent = { teamSecret: T1, facilitatorSecret: F1 };
  const start = facil({ teamGen: null, facilitatorGen: null });
  const reply = { team: false, facilitator: true, linkGen: { team: 3, facilitator: 4 } };
  const next = links.applyChecked(start, sent, reply);
  assert.equal(next.teamSecret, null);
  assert.equal(next.facilitatorSecret, F1);
  assert.equal(next.facilitatorGen, 4);
});

test('a check reply whose sent secret no longer matches storage changes nothing', () => {
  const start = facil({ teamSecret: T2, teamGen: null });
  const reply = { team: false, facilitator: null, linkGen: GEN };
  const next = links.applyChecked(start, { teamSecret: T1 }, reply);
  assert.equal(next.teamSecret, T2);
  assert.equal(next.teamGen, null);
});

test('a true reply older than the team watermark leaves the secret a candidate', () => {
  const start = facil({ teamGen: null, teamSeen: 2, facilitatorSeen: 1 });
  const reply = { team: true, facilitator: null, linkGen: { team: 1, facilitator: 1 } };
  const next = links.applyChecked(start, { teamSecret: T1 }, reply);
  assert.deepEqual(next, start);
  assert.deepEqual(links.unchecked(next), { teamSecret: T1 });
});

test('a secrets event with only facilitatorSecret leaves the team gen untouched', () => {
  const start = facil({ teamGen: null });
  const event = { type: 'secrets', facilitatorSecret: F2, linkGen: { team: 9, facilitator: 2 } };
  const next = links.applySecrets(start, event);
  assert.equal(next.facilitatorSecret, F2);
  assert.equal(next.facilitatorGen, 2);
  assert.equal(next.teamSecret, T1);
  assert.equal(next.teamGen, null);
});

test('a secrets event with a null team secret clears it; a missing facil starts empty', () => {
  const locked = links.applySecrets(facil(), { teamSecret: null, linkGen: { team: 2 } });
  assert.equal(locked.teamSecret, null);
  assert.equal(locked.teamGen, null);
  const fresh = links.applySecrets(null, { teamSecret: T2, linkGen: { team: 3, facilitator: 1 } });
  assert.deepEqual(fresh, {
    teamSecret: T2,
    teamGen: 3,
    teamSeen: 3,
    facilitatorSecret: null,
    facilitatorGen: null,
    facilitatorSeen: 1,
    epoch: 0,
  });
});

test('usable reports only secrets with a known gen', () => {
  assert.deepEqual(links.usable(facil()), { team: true, facilitator: true });
  assert.deepEqual(links.usable(facil({ teamGen: null })), { team: false, facilitator: true });
  assert.deepEqual(links.usable(null), { team: false, facilitator: false });
});

const LOCKED = { type: 'secrets', teamSecret: null, linkGen: { team: 2, facilitator: 1 } };
const QUEUED = { type: 'secrets', teamSecret: T1, linkGen: { team: 1, facilitator: 1 } };

test('a secrets event older than the watermark another tab stored is ignored', () => {
  const tabA = links.applySecrets(links.normalise(facil()), LOCKED);
  assert.equal(tabA.teamSecret, null);
  assert.equal(tabA.teamSeen, 2);
  const tabB = links.applySecrets(tabA, QUEUED);
  assert.equal(tabB.teamSecret, null);
  assert.deepEqual(links.usable(tabB), { team: false, facilitator: true });
});

test('an older board after a newer secret keeps the secret', () => {
  const issued = { type: 'secrets', teamSecret: T2, linkGen: { team: 3, facilitator: 1 } };
  const start = links.applySecrets(links.normalise(facil()), issued);
  const next = links.observe(start, { team: 2, facilitator: 1 });
  assert.equal(next.teamSecret, T2);
  assert.equal(next.teamGen, 3);
  assert.equal(next.teamSeen, 3);
});

test('an equal-generation replay is idempotent', () => {
  const issued = { type: 'secrets', teamSecret: T2, linkGen: { team: 3, facilitator: 1 } };
  const once = links.applySecrets(links.normalise(facil()), issued);
  assert.deepEqual(links.applySecrets(once, issued), once);
  assert.deepEqual(links.observe(once, issued.linkGen), once);
});

test('a links_checked true below the watermark is not applied, and watermarks never fall', () => {
  const start = facil({ teamGen: null, teamSeen: 4, facilitatorSeen: 1 });
  const reply = { team: true, facilitator: null, linkGen: { team: 3, facilitator: 1 } };
  const next = links.applyChecked(start, { teamSecret: T1 }, reply);
  assert.equal(next.teamGen, null);
  assert.equal(next.teamSeen, 4);
});

test('a stale refusal raises the watermark and drops an older verified secret', () => {
  const next = links.observe(links.normalise(facil()), { team: 3, facilitator: 1 });
  assert.equal(next.teamSecret, null);
  assert.equal(next.teamSeen, 3);
  assert.equal(links.usable(next).team, false);
});

test('a #f= only fragment keeps the stored team secret, its gen and the watermarks', () => {
  const stored = facil({ teamSeen: 1, facilitatorSeen: 1 });
  const next = links.mergeFragment(stored, { facilitatorSecret: F2 });
  assert.equal(next.teamSecret, T1);
  assert.equal(next.teamGen, 1);
  assert.equal(next.facilitatorSecret, F2);
  assert.equal(next.facilitatorGen, null);
  assert.deepEqual([next.teamSeen, next.facilitatorSeen], [1, 1]);
});

test('a fragment secret equal to the stored one keeps its gen; a new team secret is unverified', () => {
  const next = links.mergeFragment(facil(), { facilitatorSecret: F1, teamSecret: T2 });
  assert.equal(next.facilitatorGen, 1);
  assert.equal(next.teamSecret, T2);
  assert.equal(next.teamGen, null);
  const fresh = links.mergeFragment(null, { facilitatorSecret: F1 });
  assert.equal(fresh.facilitatorSecret, F1);
  assert.equal(fresh.teamSecret, null);
});

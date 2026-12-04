'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ME = 'me';
const ANN = { id: 'ann', name: 'Ann', colour: '#aabbcc' };
const NOTE = { id: 'i1', kind: 'note', number: 3, authorId: ME, text: 'hello', deletedAt: 5 };

let view;
let boardState;
test.before(async () => {
  view = await import('../public/js/panels/activity.js');
  boardState = await import('../public/js/board-state.js');
});

const entry = (kind, extra = {}) => ({
  id: 1,
  at: 0,
  kind,
  itemId: 'i1',
  ref: '#3',
  detail: null,
  actor: ANN,
  ...extra,
});

function stateWith({ deleted, facilitator = false, activity = [] }) {
  return boardState.initialState({
    participantId: ME,
    board: { serverNow: 0 },
    team: [{ id: ME, name: 'Me', colour: '#111111', isFacilitator: facilitator, online: true }],
    revision: 1,
    items: [],
    deleted,
    activity,
    holds: [],
    edits: [],
  });
}

test('describe covers every activity kind', () => {
  const cases = [
    [entry('joined', { ref: null, itemId: null }), 'Ann joined'],
    [entry('created'), 'Ann added #3'],
    [entry('edited'), 'Ann edited #3'],
    [entry('moved', { detail: { from: 'keep', to: 'stop' } }), 'Ann moved #3 to Stop Doing'],
    [entry('moved', { detail: { from: 'stop', to: 'start' } }), 'Ann moved #3 to Start Doing'],
    [entry('moved', { detail: { from: 'start', to: 'actions' } }), 'Ann moved #3 to Actions'],
    [entry('moved', { detail: { from: 'stop', to: 'keep' } }), 'Ann moved #3 to Keep Doing'],
    [entry('resized'), 'Ann resized #3'],
    [entry('deleted'), 'Ann deleted #3'],
    [entry('restored'), 'Ann restored #3'],
    [entry('created', { detail: { from: '#14' }, ref: 'A3' }), 'Ann added A3 from #14'],
    [entry('tidied', { ref: null, itemId: null }), 'Ann tidied the board'],
    [entry('untidied', { ref: null, itemId: null }), 'Ann undid the tidy'],
    [entry('timer_started', { ref: null, itemId: null }), 'Ann started the timer'],
    [entry('timer_paused', { ref: null, itemId: null }), 'Ann paused the timer'],
    [entry('timer_reset', { ref: null, itemId: null }), 'Ann reset the timer'],
    [entry('removed', { ref: null, itemId: null, detail: { name: 'Alex' } }), 'Ann removed Alex'],
    [entry('locked', { ref: null, itemId: null }), 'Ann locked the board'],
    [entry('link_issued', { ref: null, itemId: null }), 'Ann issued a new team link'],
    [entry('purged', { ref: null, detail: { count: 12 } }), '12 deleted notes removed permanently'],
    [entry('purged', { ref: null, detail: { count: 1 } }), '1 deleted note removed permanently'],
  ];
  for (const [input, expected] of cases) assert.equal(view.describe(input), expected);
});

test('Restore shows for my deleted note and not for another when I am a member', () => {
  const mine = { ...NOTE };
  const theirs = { ...NOTE, id: 'i2', authorId: 'other' };
  const state = stateWith({ deleted: [mine, theirs] });
  assert.equal(view.canRestoreEntry(state, entry('deleted', { itemId: 'i1' })), true);
  assert.equal(view.canRestoreEntry(state, entry('deleted', { itemId: 'i2' })), false);
  assert.deepEqual(
    view.restoreList(state).map((item) => item.id),
    ['i1'],
  );
});

test('a facilitator may restore any deleted note', () => {
  const theirs = { ...NOTE, id: 'i2', authorId: 'other' };
  const state = stateWith({ deleted: [theirs], facilitator: true });
  assert.equal(view.canRestoreEntry(state, entry('deleted', { itemId: 'i2' })), true);
});

test('no Restore for a deleted entry whose note is no longer deleted', () => {
  const state = stateWith({ deleted: [] });
  assert.equal(view.canRestoreEntry(state, entry('deleted')), false);
  assert.equal(view.canRestoreEntry(state, entry('created')), false);
});

test('a deleted note with no activity row still appears in the Deleted list, newest first', () => {
  const older = { ...NOTE, id: 'a', deletedAt: 1 };
  const newer = { ...NOTE, id: 'b', number: 4, deletedAt: 9 };
  const state = stateWith({ deleted: [older, newer], activity: [] });
  assert.deepEqual(
    view.restoreList(state).map((item) => item.id),
    ['b', 'a'],
  );
});

test('deletedLabel quotes the first 40 characters', () => {
  assert.equal(view.deletedLabel(NOTE), '#3 "hello"');
  const long = { ...NOTE, text: 'x'.repeat(50) };
  assert.equal(view.deletedLabel(long), `#3 "${'x'.repeat(40)}…"`);
  assert.equal(view.deletedLabel({ ...NOTE, kind: 'action', number: 2, text: '' }), 'A2 ""');
});

test('forgetDeleted drops one deleted item and leaves the rest', () => {
  const state = stateWith({ deleted: [NOTE, { ...NOTE, id: 'i2' }] });
  const next = boardState.forgetDeleted(state, 'i1');
  assert.deepEqual(Object.keys(next.deleted), ['i2']);
});

test('teamOrder puts online first, keeps order within groups and does not mutate', async () => {
  const { teamOrder } = await import('../public/js/board-view.js');
  const team = [
    { id: 'a', online: false },
    { id: 'b', online: true },
    { id: 'c', online: false },
    { id: 'd', online: true },
  ];
  const copy = [...team];
  assert.deepEqual(
    teamOrder(team).map((p) => p.id),
    ['b', 'd', 'a', 'c'],
  );
  assert.deepEqual(team, copy);
});

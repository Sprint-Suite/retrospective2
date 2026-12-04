'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket: WsClient } = require('ws');
const { ORIGIN, startServer, makeBoard } = require('./helpers/wsHarness');

const GEO = { x: 10, y: 80, w: 180, h: 130 };

let ed;
let createLink;
let env;
test.before(async () => {
  ed = await import('../public/js/model/editor.js');
  ({ createLink } = await import('../public/js/model/link.js'));
});
test.beforeEach(async () => {
  env = await startServer();
});
test.afterEach(() => env.stop());

// Messages as they arrive, and until(match): the first one that matches, now or later.
function mailbox() {
  const inbox = [];
  const waiters = [];
  const receive = (msg) => {
    inbox.push(msg);
    waiters.splice(0).forEach((check) => check());
  };
  const until = (match) =>
    new Promise((resolve) => {
      const check = () => {
        const found = inbox.find(match);
        if (found) resolve(found);
        else waiters.push(check);
      };
      check();
    });
  return { inbox, receive, until };
}

// A tab on the real routes through model/link.js; hello() picks the next credentials.
function tab(board, hello) {
  const { inbox, receive, until } = mailbox();
  const link = createLink({
    open: () => {
      const ws = new WsClient(env.url, { headers: { Origin: ORIGIN } });
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'hello', boardId: board.id, ...hello() }));
      });
      return ws;
    },
    onMessage: (event) => receive(JSON.parse(event.data)),
    onClose: () => {},
  });
  const welcome = () => {
    inbox.length = 0;
    link.connect();
    return until((m) => m.type === 'welcome');
  };
  return { link, inbox, until, welcome };
}

const itemIn = (welcome, id) => welcome.items.find((item) => item.id === id);

test('a save whose reply is lost is reconciled from the next welcome: closes, sends nothing', async () => {
  const board = makeBoard(env.db, env.clock);
  const a = tab(board, () => ({ participantToken: board.creatorToken }));
  await a.welcome();
  a.link.send({ type: 'create', kind: 'note', ref: 'c1', ...GEO });
  const { item } = await a.until((m) => m.type === 'item_created');
  const saved = ed.finish(ed.typed(ed.openEditor(item, 'c1'), 'lost ack'), 's1', 0);
  saved.send.forEach((msg) => a.link.send(msg));
  a.link.drop();
  const offline = ed.editorDisconnected(saved.editor);

  const welcome = await a.welcome();
  assert.equal(
    a.inbox.some((m) => m.ref === 's1'),
    false,
  );
  const out = ed.editorWelcomed(offline, itemIn(welcome, item.id), 'w1');
  assert.deepEqual(out, { editor: null, send: [] });
});

// Two tabs of one participant: the lease belongs to tab A's socket, not to the person.
async function twoTabs() {
  const board = makeBoard(env.db, env.clock);
  const creds = () => ({ participantToken: board.creatorToken });
  const a = tab(board, creds);
  const b = tab(board, creds);
  await a.welcome();
  await b.welcome();
  a.link.send({ type: 'create', kind: 'note', ref: 'c1', ...GEO });
  const { item } = await a.until((m) => m.type === 'item_created');
  await b.until((m) => m.type === 'editing');
  return { a, b, item };
}

const heldFor = (tabB, ref) => tabB.until((m) => m.type === 'refused' && m.ref === ref);

test('tab B asking for a note tab A is editing is refused and shows HELD with its draft', async () => {
  const { b, item } = await twoTabs();
  const opening = ed.editorOpening(null, item, 'e1');
  opening.send.forEach((msg) => b.link.send(msg));
  const draft = ed.typed(opening.editor, 'from tab B');
  const shown = ed.editorEvent(draft, await heldFor(b, 'e1')).editor;
  assert.equal(shown.notice, ed.HELD_MESSAGE);
  assert.equal(shown.draft, 'from tab B');
});

test('after a reconnect, tab B’s edit_start is refused while tab A holds the lease', async () => {
  const { b, item } = await twoTabs();
  const draft = ed.typed(ed.openEditor(item, 'e1'), 'from tab B');
  b.link.drop();
  const welcome = await b.welcome();
  const back = ed.editorWelcomed(ed.editorDisconnected(draft), itemIn(welcome, item.id), 'w1');
  assert.deepEqual(back.send, [{ type: 'edit_start', itemId: item.id, ref: 'w1' }]);
  back.send.forEach((msg) => b.link.send(msg));
  const shown = ed.editorEvent(back.editor, await heldFor(b, 'w1')).editor;
  assert.equal(shown.notice, ed.HELD_MESSAGE);
  assert.equal(shown.draft, 'from tab B');
});

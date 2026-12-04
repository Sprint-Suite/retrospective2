'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let createLink;
let editor;
test.before(async () => {
  ({ createLink } = await import('../public/js/model/link.js'));
  editor = await import('../public/js/model/editor.js');
});

// A socket the test drives by hand: emit('message', data) or emit('close').
class FakeSocket {
  constructor() {
    this.readyState = 1;
    this.listeners = {};
    this.sent = [];
    this.closed = 0;
  }

  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }

  emit(type, data) {
    (this.listeners[type] ?? []).forEach((fn) => fn({ data }));
  }

  send(text) {
    this.sent.push(JSON.parse(text));
  }

  close() {
    this.closed += 1;
    this.readyState = 3;
  }
}

function harness() {
  const sockets = [];
  const received = [];
  const closes = { count: 0 };
  const link = createLink({
    open: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    onMessage: (event) => received.push(JSON.parse(event.data)),
    onClose: () => {
      closes.count += 1;
    },
  });
  return { link, sockets, received, closes };
}

test('send goes to the current open socket only', () => {
  const { link, sockets } = harness();
  link.send({ type: 'x' });
  link.connect();
  link.send({ type: 'edit_end', itemId: 'i1' });
  assert.deepEqual(sockets[0].sent, [{ type: 'edit_end', itemId: 'i1' }]);
  sockets[0].readyState = 0;
  link.send({ type: 'y' });
  assert.equal(sockets[0].sent.length, 1);
});

test('after drop, the old socket’s late save ack never reaches the editor', () => {
  const { link, sockets, received, closes } = harness();
  link.connect();
  const item = { id: 'i1', text: '', version: 0 };
  let ed = editor.typed(editor.openEditor(item, 'e1'), 'mine');
  const saved = editor.finish(ed, 's1', 0);
  saved.send.forEach((msg) => link.send(msg));
  const ticked = editor.editorTick(saved.editor, 10000);
  ed = ticked.editor;
  assert.equal(ticked.dropSocket, true);
  link.drop();
  ed = editor.typed(ed, 'mine and more');
  sockets[0].emit('message', JSON.stringify({ type: 'item_edited', ref: 's1', item }));
  sockets[0].emit('close');
  assert.deepEqual(received, []);
  assert.equal(ed.draft, 'mine and more');
  assert.equal(ed.phase, 'offline');
  assert.equal(closes.count, 1);
  assert.equal(sockets[0].closed, 1);
  link.drop();
  assert.equal(closes.count, 1);
});

test('a superseded socket is ignored once connect makes another current', () => {
  const { link, sockets, received, closes } = harness();
  link.connect();
  link.connect();
  sockets[0].emit('message', JSON.stringify({ type: 'old' }));
  sockets[0].emit('close');
  sockets[1].emit('message', JSON.stringify({ type: 'new' }));
  assert.deepEqual(received, [{ type: 'new' }]);
  assert.equal(closes.count, 0);
  sockets[1].emit('close');
  assert.equal(closes.count, 1);
  sockets[1].emit('message', JSON.stringify({ type: 'late' }));
  assert.equal(received.length, 1);
});

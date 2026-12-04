const { WebSocket: Socket } = require('ws');

const WAIT_MS = 5000;

function parseLink(link) {
  const url = new URL(link);
  const params = new URLSearchParams(url.hash.slice(1));
  return {
    origin: url.origin,
    boardId: url.pathname.split('/').pop(),
    teamSecret: params.get('t'),
  };
}

// A participant on the real hello flow. `seen` holds every message received.
class Client {
  constructor(ws) {
    this.ws = ws;
    this.seen = [];
    this.waiters = [];
    this.counter = 0;
    ws.on('message', (data) => this.receive(JSON.parse(data.toString())));
  }

  receive(message) {
    this.seen.push(message);
    this.waiters = this.waiters.filter((waiter) => !waiter(message));
  }

  next(match) {
    const past = this.seen.find(match);
    if (past) return Promise.resolve(past);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('wsClient: timed out')), WAIT_MS);
      this.waiters.push((message) => {
        if (!match(message)) return false;
        clearTimeout(timer);
        resolve(message);
        return true;
      });
    });
  }

  send(message) {
    const ref = `c${(this.counter += 1)}`;
    this.ws.send(JSON.stringify({ ...message, ref }));
    return ref;
  }

  async create(geometry, kind = 'note') {
    const ref = this.send({ type: 'create', kind, ...geometry });
    const created = await this.next((m) => m.type === 'item_created' && m.ref === ref);
    return created.item;
  }

  save(itemId, version, text) {
    return this.request({ type: 'edit_save', itemId, version, text }, 'item_edited');
  }

  endEdit(itemId) {
    return this.request({ type: 'edit_end', itemId }, 'edit_ended');
  }

  hold(itemId) {
    return this.request({ type: 'hold', itemId }, 'held');
  }

  drag(itemId, geometry) {
    this.send({ type: 'drag', itemId, ...geometry });
  }

  // A release that moves the item echoes its ref on item_moved, not on released.
  release(itemId, geometry) {
    return this.request({ type: 'release', itemId, ...geometry }, ['released', 'item_moved']);
  }

  request(message, expected) {
    const ref = this.send(message);
    const types = [expected].flat();
    return this.next((m) => m.ref === ref && types.includes(m.type));
  }

  close() {
    this.ws.close();
  }
}

async function joinByLink(link, name) {
  const { origin, boardId, teamSecret } = parseLink(link);
  const ws = new Socket(`${origin.replace(/^http/, 'ws')}/ws`, { origin });
  const client = new Client(ws);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  ws.send(JSON.stringify({ type: 'hello', boardId, teamSecret, name }));
  const welcome = await client.next((m) => m.type === 'welcome');
  client.me = welcome.participantId;
  return client;
}

module.exports = { joinByLink };

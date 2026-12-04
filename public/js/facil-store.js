// Read-modify-write of one board's stored facil, serialised across tabs by an exclusive Web
// Lock. This tab's changes go through one queue and each lock is requested only after the
// previous change finished, so changes apply in call (socket) order. Every write keeps the
// stored watermarks as a floor. Null when the browser has no Web Locks: such a browser
// stores no link secrets.
// A change that can store secrets is tied to the epoch stored when its message arrived and
// to this tab holding the role: a clear on role loss moves the epoch on, and storing starts
// again only after allow(), which a welcome as facilitator calls.
import { clearSecrets, epochOf, normalise, observe, watermarks } from './model/links.js';

class FacilStore {
  // deps: locks (navigator.locks), name, load(), save(facil), pause() awaited between the
  // read and the write (a test hook; resolves at once in normal use).
  constructor(deps) {
    this.deps = deps;
    this.tail = Promise.resolve();
    this.mayStore = false;
  }

  async apply(change) {
    const { load, save, pause } = this.deps;
    const stored = normalise(load());
    const next = change(stored);
    await pause();
    if (!next) return stored;
    const written = observe(next, watermarks(stored));
    save(written);
    return written;
  }

  update(change) {
    const { locks, name } = this.deps;
    const run = this.tail.then(() =>
      locks.request(name, { mode: 'exclusive' }, () => this.apply(change)),
    );
    this.tail = run.catch(() => undefined);
    return run;
  }

  settled() {
    return this.tail;
  }

  allow() {
    this.mayStore = true;
  }

  allowed() {
    return this.mayStore;
  }

  epoch() {
    return epochOf(this.deps.load());
  }

  // `epoch` is the one stored when the change's message arrived.
  updateSecrets(epoch, change) {
    return this.update((stored) =>
      this.mayStore && epochOf(stored) === epoch ? change(stored) : null,
    );
  }

  clear() {
    this.mayStore = false;
    return this.update((stored) => clearSecrets(stored ?? normalise({})));
  }
}

export const createFacilStore = (deps) => (deps.locks ? new FacilStore(deps) : null);

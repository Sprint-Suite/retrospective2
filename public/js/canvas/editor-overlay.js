// The note editor: an HTML textarea laid exactly over the painted note text. Editor rules
// live in model/editor.js; this file only moves them to and from the DOM.
import {
  canDiscard,
  discard,
  editorDisconnected,
  editorEvent,
  editorKey,
  editorOpening,
  editorRoleChanged,
  editorTick,
  editorWelcomed,
  finish,
  openEditor,
  typed,
  afterOwnCreate,
  canCreate,
  unsaved,
} from '../model/editor.js';
import { canChangeText } from '../board-state.js';
import { overlayBox } from '../model/view.js';

const TICK_MS = 1000;
const RENEW_MS = 10000;
const NOTICE_GAP_PX = 4;

function element(tag, props) {
  return Object.assign(document.createElement(tag), props);
}

function buildDom(overlay) {
  const root = element('div', { className: 'cv-editor' });
  const area = element('textarea', { maxLength: 500, spellcheck: true });
  area.setAttribute('aria-label', 'Note text');
  const notice = element('p', { className: 'cv-editor-notice' });
  notice.setAttribute('role', 'status');
  const close = element('button', { type: 'button', textContent: 'Discard' });
  notice.append(element('span'), close);
  root.append(area, notice);
  area.addEventListener('input', () => overlay.change((ed) => typed(ed, area.value)));
  area.addEventListener('keydown', (event) => overlay.key(event));
  area.addEventListener('blur', () => overlay.finish());
  // Keeps focus in the textarea, so pressing Discard never blurs it into a save.
  close.addEventListener('mousedown', (event) => event.preventDefault());
  close.addEventListener('click', () => overlay.apply(discard(overlay.editor)));
  // The board pans on pointer-down and zooms on the wheel; the editor keeps its own.
  root.addEventListener('pointerdown', (event) => event.stopPropagation());
  root.addEventListener('wheel', (event) => event.ctrlKey || event.stopPropagation());
  return { root, area, notice, text: notice.firstChild, close };
}

export class EditorOverlay {
  // locate(itemId) is the note's painted geometry; showBody(itemId, visible) hides its text;
  // changed() runs after every state change.
  constructor(container, { send, newRef, drop, locate, showBody, changed }) {
    Object.assign(this, { container, send, newRef, drop, locate, showBody, changed });
    this.editor = null;
    this.view = null;
    this.timer = 0;
    this.renewedAt = 0;
    this.dom = buildDom(this);
  }

  open(item, ref, { ask = true } = {}) {
    if (!ask) {
      this.apply({ editor: openEditor(item, ref), send: [] });
    } else {
      const { editor, send } = editorOpening(this.editor, item, ref);
      this.apply({ editor, send });
    }
    if (this.editor) this.dom.area.focus();
  }

  canCreate() {
    return canCreate(this.editor);
  }

  // Our own create came back with the lease on `item`.
  created(item, ref) {
    const out = afterOwnCreate(this.editor, item, ref);
    if (!out.openNew) {
      this.apply(out);
      return;
    }
    this.finish();
    this.open(item, ref, { ask: false });
  }

  onEvent(msg, state) {
    this.apply(editorEvent(this.editor, msg));
    if (msg.type !== 'team' || !this.editor) return;
    const item = state.items[this.editor.itemId];
    this.apply(editorRoleChanged(this.editor, !item || canChangeText(state, item)));
  }

  onView(view) {
    this.view = view;
    this.place();
  }

  disconnected() {
    this.change(editorDisconnected);
  }

  welcomed(state) {
    if (!this.editor) return;
    const item = state.items[this.editor.itemId];
    this.apply(editorWelcomed(this.editor, item, this.newRef()));
  }

  hasUnsaved() {
    return unsaved(this.editor);
  }

  key(event) {
    if (editorKey(event) !== 'finish') return;
    event.preventDefault();
    if (event.key === 'Escape') event.stopPropagation();
    this.finish();
  }

  finish() {
    if (this.editor) this.apply(finish(this.editor, this.newRef(), Date.now()));
  }

  change(fn) {
    if (this.editor) this.apply({ editor: fn(this.editor), send: [] });
  }

  apply({ editor, send }) {
    const before = this.editor;
    this.editor = editor;
    send.forEach((msg) => this.send(msg));
    if (send.some((msg) => msg.type === 'edit_start')) this.renewedAt = Date.now();
    if (before && before.itemId !== editor?.itemId) this.showBody(before.itemId, true);
    this.render();
  }

  render() {
    const { editor, dom } = this;
    if (!editor) {
      this.stopTimer();
      if (dom.root.isConnected) dom.root.remove();
      this.changed?.();
      return;
    }
    if (!dom.root.isConnected) this.container.append(dom.root);
    this.showBody(editor.itemId, false);
    if (dom.area.value !== editor.draft) dom.area.value = editor.draft;
    dom.area.readOnly = editor.phase === 'saving';
    dom.text.textContent = editor.notice ?? '';
    dom.notice.hidden = editor.notice === null;
    dom.close.hidden = !canDiscard(editor);
    this.place();
    this.startTimer();
    this.changed?.();
  }

  place() {
    const geometry = this.editor && this.view && this.locate(this.editor.itemId);
    if (!geometry) return;
    const box = overlayBox(this.view, geometry);
    Object.assign(this.dom.area.style, {
      width: `${box.width}px`,
      height: `${box.height}px`,
      fontSize: `${box.fontSize}px`,
    });
    Object.assign(this.dom.root.style, { left: `${box.left}px`, top: `${box.top}px` });
    this.dom.notice.style.top = `${box.height + NOTICE_GAP_PX}px`;
  }

  startTimer() {
    if (!this.timer) this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stopTimer() {
    clearInterval(this.timer);
    this.timer = 0;
  }

  // The 10 s save timeout, and the lease renewal while it may still be held.
  tick() {
    const now = Date.now();
    const out = editorTick(this.editor, now);
    if (out.dropSocket) {
      this.apply({ editor: out.editor, send: [] });
      this.drop();
      return;
    }
    const { phase, gone, itemId } = this.editor;
    if (phase === 'offline' || gone || now - this.renewedAt < RENEW_MS) return;
    this.renewedAt = now;
    this.send({ type: 'edit_renew', itemId });
  }
}

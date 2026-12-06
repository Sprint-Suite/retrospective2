// The note editor: an HTML textarea laid exactly over the painted note text. Editor rules
// live in model/editor.js; this file only moves them to and from the DOM.
import {
  canDiscard,
  cancelDraft,
  discard,
  editorDisconnected,
  editorEvent,
  editorKey,
  editorOpening,
  editorRoleChanged,
  editorTick,
  editorWelcomed,
  finish,
  isDraft,
  openDraft,
  openEditor,
  saveDraft,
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

// A press on these keeps focus in the textarea, so it never blurs into a save; they act on click.
// Only mousedown is cancelled: WebKit drops the click of a touch whose pointerdown is cancelled.
function button(textContent, onClick, className = '') {
  const made = element('button', { type: 'button', className, textContent });
  made.addEventListener('mousedown', (event) => event.preventDefault());
  made.addEventListener('click', onClick);
  return made;
}

function buildDom(overlay) {
  const root = element('div', { className: 'cv-editor' });
  const area = element('textarea', { maxLength: 500, spellcheck: true });
  area.setAttribute('aria-label', 'Note text');
  const foot = element('div', { className: 'cv-editor-foot' });
  const actions = element('div', { className: 'cv-editor-actions' });
  const cancel = button('Cancel', () => overlay.cancel(), 'lp-btn-outline');
  const save = button('Save', () => overlay.save(), 'lp-btn-outline');
  actions.append(cancel, save);
  const notice = element('p', { className: 'cv-editor-notice' });
  notice.setAttribute('role', 'status');
  const close = button('Discard', () => overlay.apply(discard(overlay.editor)));
  notice.append(element('span'), close);
  foot.append(actions, notice);
  root.append(area, foot);
  area.addEventListener('input', () => overlay.change((ed) => typed(ed, area.value)));
  area.addEventListener('keydown', (event) => overlay.key(event));
  // Moving between the textarea and its own buttons is not leaving the editor.
  root.addEventListener('focusout', (event) => overlay.left(event.relatedTarget));
  // The board pans on pointer-down and zooms on the wheel; the editor keeps its own.
  root.addEventListener('pointerdown', (event) => event.stopPropagation());
  root.addEventListener('wheel', (event) => event.ctrlKey || event.stopPropagation());
  return { root, area, foot, actions, save, cancel, notice, text: notice.firstChild, close };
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
    this.returnFocus = null;
    this.leavingTo = null;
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

  // A new note held here until Save; returnFocus gets focus back when it closes.
  openDraft(spec, returnFocus) {
    this.finish();
    this.apply({ editor: openDraft(spec), send: [] });
    this.returnFocus = returnFocus;
    this.dom.area.focus();
  }

  save() {
    if (isDraft(this.editor)) this.apply(saveDraft(this.editor, this.newRef(), Date.now()));
  }

  cancel() {
    if (isDraft(this.editor)) this.apply(cancelDraft());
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
    if (isDraft(this.editor) && event.key === 'Enter') this.save();
    else this.finish();
  }

  // Focus left the editor for `next` (null when it went nowhere).
  left(next) {
    if (this.dom.root.contains(next)) return;
    this.leavingTo = next;
    this.finish();
    this.leavingTo = null;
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
    if (isDraft(before) && editor === null) this.restoreFocus();
  }

  // Only when focus went nowhere: a control the user moved to keeps it.
  restoreFocus() {
    const target = this.returnFocus;
    this.returnFocus = null;
    const active = document.activeElement;
    if (this.leavingTo || (active && active !== document.body)) return;
    if (target?.isConnected && !target.disabled) target.focus();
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
    if (editor.itemId) this.showBody(editor.itemId, false);
    if (dom.area.value !== editor.draft) dom.area.value = editor.draft;
    dom.area.readOnly = editor.phase === 'saving';
    dom.text.textContent = editor.notice ?? '';
    dom.notice.hidden = editor.notice === null;
    this.renderButtons(editor);
    this.place();
    this.startTimer();
    this.changed?.();
  }

  // Save and Cancel belong to a draft; Discard to an existing note after a conflict.
  renderButtons(editor) {
    const draft = isDraft(editor);
    const { actions, save, cancel, close } = this.dom;
    actions.hidden = !draft;
    save.disabled = editor.phase !== 'open';
    cancel.disabled = editor.phase === 'saving';
    close.hidden = draft || !canDiscard(editor);
  }

  geometry() {
    if (isDraft(this.editor)) return this.editor.create.geometry;
    return this.locate(this.editor.itemId);
  }

  place() {
    const geometry = this.editor && this.view && this.geometry();
    if (!geometry) return;
    const box = overlayBox(this.view, geometry);
    Object.assign(this.dom.area.style, {
      width: `${box.width}px`,
      height: `${box.height}px`,
      fontSize: `${box.fontSize}px`,
    });
    Object.assign(this.dom.root.style, { left: `${box.left}px`, top: `${box.top}px` });
    this.dom.foot.style.top = `${this.footTop(box)}px`;
    this.dom.foot.style.left = `${this.footLeft(box)}px`;
  }

  // Centred on the note, but held inside the stage, which clips whatever overflows it.
  footLeft(box) {
    const width = this.dom.foot.offsetWidth;
    const centred = box.left + (box.width - width) / 2;
    const furthest = Math.max(this.container.clientWidth - width, 0);
    return Math.min(Math.max(centred, 0), furthest) - box.left;
  }

  // Under the note, or above it when below would leave the stage and above has room.
  footTop(box) {
    const height = this.dom.foot.offsetHeight + NOTICE_GAP_PX;
    const below = box.height + box.inset + NOTICE_GAP_PX;
    const overflows = box.top + below + this.dom.foot.offsetHeight > this.container.clientHeight;
    const above = -(height + box.inset);
    return overflows && box.top + above >= 0 ? above : below;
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
    if (isDraft(this.editor) || phase === 'offline' || gone) return;
    if (now - this.renewedAt < RENEW_MS) return;
    this.renewedAt = now;
    this.send({ type: 'edit_renew', itemId });
  }
}

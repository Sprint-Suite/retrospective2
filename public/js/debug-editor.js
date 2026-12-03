// Text editor panel of the Stage 2 debug view.
import { el } from './ui.js';
import { editorEvent, editorOpening } from './debug-gesture.js';

// The edit lease lasts 30 s; renewing every 10 s survives a missed beat.
const RENEW_MS = 10000;

export function button(text, onClick) {
  const node = el('button', 'lp-btn-outline', text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

// send(messages) writes to the current socket; newRef() makes a message ref.
export class EditorPanel {
  constructor(send, newRef) {
    this.send = send;
    this.newRef = newRef;
    this.editor = null;
    this.root = el('div', 'dbg-editor');
    this.textarea = el('textarea', 'dbg-textarea');
    this.textarea.maxLength = 500;
    this.textarea.setAttribute('aria-label', 'Note text');
    this.notice = el('p', 'dbg-notice');
    this.notice.setAttribute('role', 'status');
    const save = button('Save', () => this.save());
    this.root.append(
      this.textarea,
      save,
      button('Cancel', () => this.cancel()),
      this.notice,
    );
    this.root.hidden = true;
    setInterval(() => this.renew(), RENEW_MS);
  }

  show(editor) {
    this.editor = editor;
    this.root.hidden = editor === null;
    this.notice.textContent = editor?.notice ?? '';
  }

  // The lease is either already ours (a fresh create) or asked for here. A refused
  // open of a fresh create hands its lease straight back.
  open(item, ref, { ask }) {
    const { action, editor } = editorOpening(this.editor, this.textarea.value, item, ref);
    if (action === 'refuse' && !ask) this.send([{ type: 'edit_end', itemId: item.id }]);
    if (action !== 'refuse' && ask) this.send([{ type: 'edit_start', itemId: item.id, ref }]);
    if (action === 'open') this.textarea.value = editor.draft;
    this.show(editor);
  }

  save() {
    const { itemId, version } = this.editor;
    const editor = { ...this.editor, ref: this.newRef(), draft: this.textarea.value };
    this.send([{ type: 'edit_save', itemId, version, text: editor.draft, ref: editor.ref }]);
    this.show(editor);
  }

  cancel() {
    this.send([{ type: 'edit_end', itemId: this.editor.itemId }]);
    this.show(null);
  }

  renew() {
    if (this.editor) this.send([{ type: 'edit_renew', itemId: this.editor.itemId }]);
  }

  onMessage(msg) {
    this.show(editorEvent(this.editor, msg));
  }
}

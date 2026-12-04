// The facilitator's Export menu: three downloads and Copy for Confluence. Each item sends
// an `export` request; the reply to this socket alone carries the file.
import { canMutate } from '../board-state.js';
import { confluenceHtml, confluenceText } from '../model/confluence.js';
import { el, showToast } from '../ui.js';
import { popupMenu } from './menu.js';

const REFUSALS = {
  too_soon: 'Export again in a moment',
  forbidden: 'Only a facilitator can do that',
  busy: "Couldn't export just now. Try again in a moment.",
  too_large: 'This board is too big to export',
};
const COPIED = 'Copied. Paste it into a Confluence page.';
const COPY_FAILED = "Couldn't copy. Plain text won't paste into Confluence as a table.";
const REVOKE_AFTER_MS = 1000;

function saveFile({ filename, mime, body }) {
  const url = URL.createObjectURL(new Blob([body], { type: mime }));
  const link = el('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}

let fallback = null;

function buildFallback() {
  const dialog = el('dialog', 'fc-dialog ex-dialog');
  dialog.setAttribute('aria-labelledby', 'ex-dialog-title');
  const title = el('h2', 'fc-dialog__title', 'Copy for Confluence');
  title.id = 'ex-dialog-title';
  const body = el('p', 'fc-dialog__body', 'Select all and copy, then paste into Confluence.');
  const region = el('div', 'ex-copy');
  region.contentEditable = 'true';
  region.setAttribute('aria-label', 'Board summary to copy');
  const close = el('button', 'lp-btn-primary', 'Close');
  close.type = 'button';
  close.addEventListener('click', () => dialog.close());
  const foot = el('div', 'fc-dialog__foot');
  foot.append(close);
  dialog.append(title, body, region, foot);
  document.body.append(dialog);
  return { dialog, region };
}

// The HTML is built only from escapeHtml-ed values. Its content is pre-selected, so
// copying needs only the keyboard shortcut.
function showFallback(html) {
  try {
    fallback ??= buildFallback();
    fallback.region.innerHTML = html;
    fallback.dialog.showModal();
    fallback.region.focus();
    const range = document.createRange();
    range.selectNodeContents(fallback.region);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  } catch {
    showToast(COPY_FAILED);
  }
}

// Called inside the click, so Safari keeps the user gesture for the clipboard write.
function writeClipboard(html, text) {
  const blob = (promise, type) => promise.then((s) => new Blob([s], { type }));
  const flavours = { 'text/html': blob(html, 'text/html'), 'text/plain': blob(text, 'text/plain') };
  Object.values(flavours).forEach((p) => p.catch(() => undefined));
  try {
    return navigator.clipboard.write([new ClipboardItem(flavours)]);
  } catch (err) {
    return Promise.reject(err);
  }
}

class ExportPanel {
  constructor({ send }) {
    this.send = send;
    this.pending = new Map();
    this.button = document.getElementById('export-button');
    const menu = document.getElementById('export-menu');
    this.menu = popupMenu(this.button, menu);
    menu.querySelectorAll('[data-format]').forEach((item) => {
      item.addEventListener('click', () => this.download(item.dataset.format));
    });
    document.getElementById('confluence-button').addEventListener('click', () => this.copy());
  }

  // Resolves with the reply; rejects on a refusal (already toasted) or a lost socket.
  request(format) {
    this.menu.close();
    return new Promise((resolve, reject) => {
      this.pending.set(this.send({ type: 'export', format }), { resolve, reject });
    });
  }

  download(format) {
    this.request(format).then(saveFile, () => undefined);
  }

  copy() {
    const exp = this.request('json').then((reply) => JSON.parse(reply.body));
    const html = exp.then(confluenceHtml);
    writeClipboard(html, exp.then(confluenceText)).then(
      () => showToast(COPIED),
      () => html.then(showFallback, () => undefined),
    );
  }

  update(state, msg) {
    this.button.disabled = !canMutate(state);
    if (msg.type === 'disconnected') this.dropPending();
    const waiting = msg.ref === undefined ? undefined : this.pending.get(msg.ref);
    if (!waiting) return;
    this.pending.delete(msg.ref);
    if (msg.type === 'export') waiting.resolve(msg);
    else if (msg.type === 'refused') {
      showToast(REFUSALS[msg.code] ?? REFUSALS.busy);
      waiting.reject(new Error(msg.code));
    }
  }

  dropPending() {
    for (const { reject } of this.pending.values()) reject(new Error('disconnected'));
    this.pending.clear();
  }
}

// options: { send, onBoardState }
export function wireExport(options) {
  const panel = new ExportPanel(options);
  options.onBoardState((state, msg) => panel.update(state, msg));
  return panel;
}

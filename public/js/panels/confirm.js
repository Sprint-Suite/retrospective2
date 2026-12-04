// A themed yes/no on a native <dialog>. Title and body go in through textContent, so names
// in them are never parsed as markup.
import { el } from '../ui.js';

let parts = null;

function build() {
  const dialog = el('dialog', 'fc-dialog');
  dialog.setAttribute('aria-labelledby', 'fc-dialog-title');
  const title = el('h2', 'fc-dialog__title');
  title.id = 'fc-dialog-title';
  const body = el('p', 'fc-dialog__body');
  const cancel = el('button', 'lp-btn-outline', 'Cancel');
  const confirm = el('button', 'lp-btn-primary', '');
  cancel.type = 'button';
  confirm.type = 'button';
  const foot = el('div', 'fc-dialog__foot');
  foot.append(cancel, confirm);
  dialog.append(title, body, foot);
  cancel.addEventListener('click', () => dialog.close('cancel'));
  confirm.addEventListener('click', () => dialog.close('confirm'));
  document.body.append(dialog);
  return { dialog, title, body, confirm, cancel };
}

// Resolves true only for the confirm button; Esc and Cancel resolve false, and so does a
// second ask while one is open.
export function confirmDialog({ title, body, confirmLabel }) {
  parts ??= build();
  const { dialog } = parts;
  if (dialog.open) return Promise.resolve(false);
  parts.title.textContent = title;
  parts.body.textContent = body;
  parts.confirm.textContent = confirmLabel;
  dialog.returnValue = '';
  dialog.showModal();
  parts.cancel.focus();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), {
      once: true,
    });
  });
}

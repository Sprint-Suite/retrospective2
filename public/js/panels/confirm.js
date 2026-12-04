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
  const field = el('label', 'fc-dialog__field');
  const input = el('input', 'fc-dialog__input');
  input.type = 'text';
  input.autocomplete = 'off';
  field.append(el('span', 'fc-dialog__label', 'Board name'), input);
  field.hidden = true;
  dialog.append(title, body, field, foot);
  cancel.addEventListener('click', () => dialog.close('cancel'));
  confirm.addEventListener('click', () => dialog.close('confirm'));
  document.body.append(dialog);
  return { dialog, title, body, field, input, confirm, cancel };
}

// Resolves false for Cancel and Esc (and for a second ask while one is open), true for
// Confirm, or the typed text when typeToConfirm is set. With typeToConfirm a labelled input
// appears and Confirm stays disabled until the trimmed input equals it.
export function confirmDialog({ title, body, confirmLabel, typeToConfirm }) {
  parts ??= build();
  const { dialog, input, field, confirm } = parts;
  if (dialog.open) return Promise.resolve(false);
  parts.title.textContent = title;
  parts.body.textContent = body;
  confirm.textContent = confirmLabel;
  field.hidden = typeToConfirm === undefined;
  input.value = '';
  confirm.disabled = typeToConfirm !== undefined;
  input.oninput = () => {
    confirm.disabled = input.value.trim() !== typeToConfirm;
  };
  dialog.returnValue = '';
  dialog.showModal();
  parts.cancel.focus();
  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        if (dialog.returnValue !== 'confirm') resolve(false);
        else resolve(typeToConfirm === undefined ? true : input.value.trim());
      },
      { once: true },
    );
  });
}

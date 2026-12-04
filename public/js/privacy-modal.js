// Opens the privacy note in a modal <dialog> from any a[data-privacy-modal],
// styled by the shared licence-modal rules. The text is read from /privacy, so
// that page stays the only copy: every h2, p and ul in its <main> (the h1 is the
// dialog title). Section h2s become h3s under the dialog's own h2. Without
// showModal, or if the fetch fails, the link navigates to /privacy as normal.

let dialog = null;
let loading = null;
let trigger = null;

function buildDialog(blocks) {
  const el = document.createElement('dialog');
  el.className = 'licence-modal privacy-modal';
  el.setAttribute('aria-labelledby', 'privacy-modal-title');
  el.innerHTML = `
    <header class="licence-modal__head">
      <h2 id="privacy-modal-title" tabindex="-1">Privacy</h2>
    </header>
    <div class="licence-modal__body"></div>
    <footer class="licence-modal__foot">
      <button type="button" class="btn btn-ghost licence-modal__close">Close</button>
    </footer>`;
  el.querySelector('.licence-modal__body').append(...blocks);
  el.querySelector('.licence-modal__close').addEventListener('click', () => el.close());
  el.addEventListener('click', (e) => {
    if (e.target === el) el.close();
  });
  el.addEventListener('close', () => {
    if (trigger && trigger.isConnected) trigger.focus();
    trigger = null;
  });
  document.body.appendChild(el);
  return el;
}

// Section headings sit under the dialog's h2, so they drop one level.
function importBlock(node) {
  if (node.tagName !== 'H2') return document.importNode(node, true);
  const h3 = document.createElement('h3');
  h3.append(...[...node.childNodes].map((n) => document.importNode(n, true)));
  return h3;
}

async function loadBlocks(href) {
  const res = await fetch(href);
  if (!res.ok) throw new Error(`privacy fetch ${res.status}`);
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  const source = [...doc.querySelectorAll('main > h2, main > p, main > ul')];
  if (!source.some((n) => n.tagName === 'P')) throw new Error('privacy text missing');
  const nodes = source.map(importBlock);
  nodes.forEach((n) => n.querySelectorAll('a').forEach((a) => a.classList.add('lnk')));
  return nodes;
}

async function openPrivacy(link) {
  if (dialog?.open) return;
  try {
    loading ??= loadBlocks(link.href).then(buildDialog);
    dialog = await loading;
  } catch {
    loading = null;
    location.assign(link.href);
    return;
  }
  if (dialog.open) return;
  trigger = link;
  dialog.showModal();
  dialog.querySelector('.licence-modal__body').scrollTop = 0;
  dialog.querySelector('#privacy-modal-title').focus();
}

if (typeof HTMLDialogElement === 'function' && 'showModal' in HTMLDialogElement.prototype) {
  document.addEventListener('click', (e) => {
    const link = e.target instanceof Element && e.target.closest('a[data-privacy-modal]');
    if (!link || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openPrivacy(link);
  });
}

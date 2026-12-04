// A small menu floating above the selected note: Edit and Delete, for whoever may change it.
import { canChangeText, canMutate } from '../board-state.js';
import { toScreen } from '../model/view.js';
import { el } from '../ui.js';

const GAP_PX = 8;

function button(label, onClick) {
  const node = el('button', 'lp-btn-outline', label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function buildRoot(container, onEdit, onDelete) {
  const root = el('div', 'cv-note-menu');
  root.hidden = true;
  root.setAttribute('role', 'toolbar');
  root.setAttribute('aria-label', 'Note actions');
  root.append(button('Edit', onEdit), button('Delete', onDelete));
  // The board pans on pointer-down; the menu keeps its own.
  root.addEventListener('pointerdown', (event) => event.stopPropagation());
  container.append(root);
  return root;
}

// deps: container, getState(), selected(), view(), shownAt(id), editing(id), onEdit(item),
// onDelete(item).
export function createNoteMenu(deps) {
  const current = () => deps.getState().items[deps.selected()] ?? null;
  const act = (run) => () => current() && run(current());
  const root = buildRoot(deps.container, act(deps.onEdit), act(deps.onDelete));

  function target() {
    const state = deps.getState();
    const item = current();
    const idle = item && !state.holds[item.id] && !deps.editing(item.id);
    return idle && canMutate(state) && canChangeText(state, item) ? item : null;
  }

  function refresh() {
    const item = target();
    const shown = item && deps.shownAt(item.id);
    root.hidden = !shown;
    if (!shown) return;
    const top = toScreen(deps.view(), { x: shown.x + shown.w / 2, y: shown.y });
    root.style.left = `${top.x}px`;
    root.style.top = `${Math.max(top.y - GAP_PX, root.offsetHeight + GAP_PX)}px`;
  }

  function deleteSelected() {
    if (!target()) return false;
    deps.onDelete(current());
    return true;
  }

  return { refresh, deleteSelected };
}

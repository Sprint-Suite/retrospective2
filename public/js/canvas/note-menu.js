// A small menu floating above the selected item. Anyone may make an action from a note;
// Edit, Owner and Delete are for whoever may change the item.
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

// act(handler) wraps a deps handler to run on the selected item.
function buildRoot(deps, act) {
  const root = el('div', 'cv-note-menu');
  root.hidden = true;
  root.setAttribute('role', 'toolbar');
  root.setAttribute('aria-label', 'Note actions');
  const buttons = {
    createAction: button('Create action', act(deps.onCreateAction)),
    edit: button('Edit', act(deps.onEdit)),
    owner: button('Owner', act(deps.onOwner)),
    delete: button('Delete', act(deps.onDelete)),
  };
  root.append(...Object.values(buttons));
  // The board pans on pointer-down; the menu keeps its own.
  root.addEventListener('pointerdown', (event) => event.stopPropagation());
  deps.container.append(root);
  return { root, buttons };
}

// Which buttons an item shows to this person; none means no menu.
function shownButtons(state, item) {
  const changes = canChangeText(state, item);
  const note = item.kind === 'note';
  return { createAction: note, edit: changes, owner: changes && !note, delete: changes };
}

function placeAbove(root, view, at) {
  const top = toScreen(view, { x: at.x + at.w / 2, y: at.y });
  root.style.left = `${top.x}px`;
  root.style.top = `${Math.max(top.y - GAP_PX, root.offsetHeight + GAP_PX)}px`;
}

// deps: container, getState(), selected(), view(), shownAt(id), editing(id), onEdit(item),
// onDelete(item), onCreateAction(item), onOwner(item).
export function createNoteMenu(deps) {
  const current = () => deps.getState().items[deps.selected()] ?? null;
  const act = (run) => () => current() && run(current());
  const { root, buttons } = buildRoot(deps, act);

  function target() {
    const state = deps.getState();
    const item = current();
    const idle = item && !state.holds[item.id] && !deps.editing(item.id);
    return idle && canMutate(state) ? item : null;
  }

  function refresh() {
    const item = target();
    const shown = item && shownButtons(deps.getState(), item);
    const at = shown && Object.values(shown).some(Boolean) && deps.shownAt(item.id);
    root.hidden = !at;
    if (!at) return;
    for (const [name, node] of Object.entries(buttons)) node.hidden = !shown[name];
    placeAbove(root, deps.view(), at);
  }

  function deleteSelected() {
    const item = target();
    if (!item || !canChangeText(deps.getState(), item)) return false;
    deps.onDelete(item);
    return true;
  }

  return { refresh, deleteSelected };
}

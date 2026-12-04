// The owner field: an input over an action, suggesting Team names. Enter saves, Esc and
// blur cancel. One at a time.
import { canChangeText, canMutate } from '../board-state.js';
import { scaleOf, toScreen } from '../model/view.js';
import { el } from '../ui.js';

const MAX_OWNER = 60;
const LIST_ID = 'cv-owner-team';

function buildDom() {
  const root = el('div', 'cv-owner');
  const input = el('input');
  Object.assign(input, { type: 'text', maxLength: MAX_OWNER, autocomplete: 'off' });
  input.setAttribute('list', LIST_ID);
  input.setAttribute('aria-label', 'Action owner');
  const list = el('datalist');
  list.id = LIST_ID;
  root.append(input, list);
  // The board pans on pointer-down; the field keeps its own.
  root.addEventListener('pointerdown', (event) => event.stopPropagation());
  return { root, input, list };
}

function fillTeam(list, team) {
  list.replaceChildren(...team.map((member) => el('option', null, member.name)));
}

function placeOver(root, view, at) {
  const corner = toScreen(view, { x: at.x, y: at.y + at.h / 2 });
  Object.assign(root.style, {
    left: `${corner.x}px`,
    top: `${corner.y}px`,
    width: `${at.w * scaleOf(view)}px`,
  });
}

class OwnerEditor {
  // deps: container, getState(), view(), shownAt(id), send(msg); send adds the ref and
  // shows any refusal.
  constructor(deps) {
    this.deps = deps;
    this.itemId = null;
    this.dom = buildDom();
    this.dom.input.addEventListener('keydown', (event) => this.key(event));
    this.dom.input.addEventListener('blur', () => this.close());
  }

  open(item) {
    this.close();
    this.itemId = item.id;
    fillTeam(this.dom.list, this.deps.getState().team);
    this.dom.input.value = item.owner;
    this.deps.container.append(this.dom.root);
    this.refresh();
    this.dom.input.focus();
  }

  close() {
    if (this.itemId === null) return;
    this.itemId = null;
    this.dom.root.remove();
  }

  key(event) {
    if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter') this.save();
    else this.close();
  }

  save() {
    const owner = this.dom.input.value.trim().slice(0, MAX_OWNER);
    this.deps.send({ type: 'set_owner', itemId: this.itemId, owner });
    this.close();
  }

  // Follows the action; closes once it is gone or no longer this person's to change.
  refresh() {
    if (this.itemId === null) return;
    const state = this.deps.getState();
    const item = state.items[this.itemId];
    const at = item && this.deps.shownAt(this.itemId);
    if (at && canMutate(state) && canChangeText(state, item))
      placeOver(this.dom.root, this.deps.view(), at);
    else this.close();
  }
}

export const createOwnerEditor = (deps) => new OwnerEditor(deps);

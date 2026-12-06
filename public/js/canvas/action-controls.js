// Actions in the client: drops that link or make an action, Create action, link lines,
// the owner field, and the words for their refusals.
import { dropOutcome } from '../model/drop.js';
import { FULL_MESSAGE } from '../model/editor.js';
import { shade } from '../model/style.js';
import { revealRect } from '../model/view.js';
import { showToast } from '../ui.js';
import { flashCard } from './action-card.js';
import { createOwnerEditor } from './owner-editor.js';

export { FULL_MESSAGE };
const REFUSALS = {
  board_full: FULL_MESSAGE,
  link_limit: 'That action already has 20 links',
  gone: 'That note is no longer on the board',
  not_a_note: 'Only a note can be linked to an action',
  forbidden: 'You can no longer change this action',
};
const REFUSED = 'The action could not be changed';
const FLASH_SHADE = 0.35;

class ActionControls {
  // deps: stage, notes, container, getState(), send(msg), newRef(), created(item, ref).
  constructor(deps) {
    this.deps = deps;
    this.creating = new Set();
    this.pending = new Set();
    this.owner = createOwnerEditor({
      ...deps,
      send: (msg) => this.send(msg),
      view: () => deps.stage.getView(),
      shownAt: (id) => deps.notes.shownAt(id),
    });
    deps.stage.onViewChange(() => this.owner.refresh());
    deps.stage.stage.on('click tap', (event) => this.clicked(event.target));
  }

  send(msg, refs = this.pending) {
    const ref = this.deps.newRef();
    refs.add(ref);
    this.deps.send({ ...msg, ref });
  }

  outcome(id, geometry) {
    return dropOutcome(this.deps.getState(), id, geometry);
  }

  dropped(noteId, outcome) {
    if (outcome.kind === 'link') this.send({ type: 'link', itemId: outcome.actionId, noteId });
    if (outcome.kind === 'to_actions') this.createFrom(noteId);
  }

  createFrom(noteId) {
    this.send({ type: 'create_action', noteId }, this.creating);
  }

  isOwnCreate(msg) {
    return msg.type === 'item_created' && this.creating.has(msg.ref);
  }

  // After the board has applied and painted msg.
  onEvent(msg) {
    if (this.isOwnCreate(msg)) {
      this.creating.delete(msg.ref);
      this.reveal(msg.item);
      this.deps.created(msg.item, msg.ref);
    }
    if (msg.type === 'refused' && (this.creating.delete(msg.ref) || this.pending.delete(msg.ref))) {
      showToast(REFUSALS[msg.code] ?? REFUSED);
    }
    this.owner.refresh();
  }

  disconnected() {
    this.creating.clear();
    this.pending.clear();
    this.owner.close();
  }

  // × controls depend on the connection, which no item change records.
  repaint() {
    const state = this.deps.getState();
    const ids = Object.values(state.items).filter((item) => item.kind === 'action');
    this.deps.notes.sync(state, { added: [], removed: [], changed: ids.map((item) => item.id) });
  }

  reveal(rect) {
    const { stage, container } = this.deps;
    const size = { width: container.clientWidth, height: container.clientHeight };
    const view = revealRect(stage.getView(), rect, size, stage.boardHeight());
    stage.setView(view, { animate: true });
  }

  clicked(target) {
    const noteId = target.getAttr?.('noteId');
    if (!noteId) return;
    const action = target.findAncestor('.note');
    if (target.name() === 'unlink') this.send({ type: 'unlink', itemId: action.id(), noteId });
    else if (target.name() === 'link') this.showSource(noteId);
  }

  showSource(noteId) {
    const { notes, getState } = this.deps;
    const item = getState().items[noteId];
    const card = notes.node(noteId)?.findOne('.card');
    if (!item || !card) return;
    this.reveal(notes.shownAt(noteId) ?? item);
    flashCard(card, shade(card.fill(), FLASH_SHADE), () => notes.update(noteId, { move: false }));
  }
}

export const createActionControls = (deps) => new ActionControls(deps);

// Read-only probe additions; groupOf(ref) is the painted group or null.
export function actionProbe(groupOf, container) {
  const footer = (ref, name) => groupOf(ref)?.find(`.${name}`) ?? [];
  return {
    links: (ref) => footer(ref, 'link').map((node) => node.text()),
    owner: (ref) => footer(ref, 'owner')[0]?.text() ?? null,
    linkAt(ref, index) {
      const node = footer(ref, 'link')[index];
      if (!node) return null;
      const r = node.getClientRect();
      const box = container.getBoundingClientRect();
      return { x: box.left + r.x + r.width / 2, y: box.top + r.y + r.height / 2 };
    },
  };
}

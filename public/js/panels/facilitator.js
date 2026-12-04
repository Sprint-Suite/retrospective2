// The facilitator's banner controls: Tidy / Undo tidy, Invite or Share new link, and the ⋯
// menu (Lock board, Copy facilitator link, Regenerate facilitator link), plus Remove on Team
// rows. Invite shows whenever this browser holds a proven team link; Share new link only
// on a locked board without one. The server is the authority on the role; these are hidden from everyone else.
// Link secrets belong to the shell: `links()` says which links are proven current, and
// copyInvite / copyFacilitator copy them.
import { canMutate, isFacilitator } from '../board-state.js';
import { showToast } from '../ui.js';
import { confirmDialog } from './confirm.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const REFUSALS = {
  busy: (m) => `${plural(m.count ?? 0, 'note')} being moved. Try again in a moment.`,
  nothing: () => 'The notes are already tidy',
  no_undo: () => 'There is nothing to undo',
  forbidden: () => 'Only a facilitator can do that',
  already_locked: () => 'The board is already locked',
  not_locked: () => 'Lock the board before sharing a new link',
  gone: () => 'That person has already been removed',
};
// A copy outside a click may be refused (Safari, iPad); Invite is shown by then, so it
// copies the same link inside its own click.
const SHARED = ['New team link copied', 'New team link ready. Press Invite to copy it.'];
const LOCK = {
  title: 'Lock the board?',
  body: 'The current team link stops working. People already on the board stay. Share new link invites anyone still to join.',
  confirmLabel: 'Lock board',
};
const REGENERATE = {
  title: 'Regenerate the facilitator link?',
  body: 'The old facilitator link stops working, and any other facilitator becomes a team member.',
  confirmLabel: 'Regenerate',
};

const $ = (id) => document.getElementById(id);

const dom = () => ({
  root: $('facilitator-actions'),
  tidy: $('tidy-button'),
  invite: $('invite-button'),
  share: $('share-button'),
  more: $('more-button'),
  menu: $('more-menu'),
  lock: $('lock-button'),
  copyFacilitator: $('copy-facilitator-button'),
  regenerate: $('regenerate-button'),
});

class FacilitatorPanel {
  constructor(options) {
    Object.assign(this, options);
    this.dom = dom();
    this.state = null;
    this.pending = new Map();
    this.wire();
  }

  wire() {
    const { tidy, invite, share, more, lock, copyFacilitator, regenerate } = this.dom;
    tidy.addEventListener('click', () => {
      this.request(this.state.board.tidyUndo ? 'untidy' : 'tidy');
    });
    invite.addEventListener('click', () => this.copyInvite());
    share.addEventListener('click', () => this.request('share'));
    more.addEventListener('click', () => this.toggleMenu());
    lock.addEventListener('click', () => this.confirmed(LOCK, 'lock'));
    copyFacilitator.addEventListener('click', () => {
      this.closeMenu();
      this.copyFacilitator();
    });
    regenerate.addEventListener('click', () =>
      this.confirmed(REGENERATE, 'regenerate_facilitator'),
    );
    document.addEventListener('pointerdown', (event) => {
      if (!this.dom.more.parentElement.contains(event.target)) this.closeMenu();
    });
    this.dom.menu.parentElement.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || this.dom.menu.hidden) return;
      this.closeMenu();
      this.dom.more.focus();
    });
  }

  request(type, extra = {}) {
    this.pending.set(this.send({ type, ...extra }), type);
  }

  async confirmed(question, type) {
    this.closeMenu();
    if (await confirmDialog(question)) this.request(type);
  }

  // Remove on a Team row; the name reaches the dialog through textContent.
  async removePerson(person) {
    const question = {
      title: `Remove ${person.name}?`,
      body: `${person.name} is disconnected and can't rejoin. Their notes stay on the board.`,
      confirmLabel: 'Remove',
    };
    if (await confirmDialog(question)) {
      this.request('remove_participant', { participantId: person.id });
    }
  }

  toggleMenu() {
    const open = this.dom.menu.hidden;
    this.dom.menu.hidden = !open;
    this.dom.more.setAttribute('aria-expanded', String(open));
  }

  closeMenu() {
    this.dom.menu.hidden = true;
    this.dom.more.setAttribute('aria-expanded', 'false');
  }

  update(state, msg) {
    this.state = state;
    this.answer(msg);
    this.refresh();
  }

  // The first reply carrying one of our refs settles it: a refusal shows why, a share or
  // regenerate copies the link its `secrets` event just stored.
  answer(msg) {
    const type = msg.ref === undefined ? undefined : this.pending.get(msg.ref);
    if (type === undefined) return;
    this.pending.delete(msg.ref);
    if (msg.type === 'refused') showToast((REFUSALS[msg.code] ?? REFUSALS.forbidden)(msg));
    else if (msg.type === 'secrets' && type === 'share') this.copyInvite(...SHARED);
    else if (msg.type === 'secrets' && type === 'regenerate_facilitator') this.copyFacilitator();
  }

  refresh() {
    const { state } = this;
    if (!state?.board) return;
    const shown = isFacilitator(state);
    const { root, tidy, invite, share, lock, copyFacilitator } = this.dom;
    root.hidden = !shown;
    if (!shown) this.closeMenu();
    const { locked, tidyUndo } = state.board;
    const usable = this.links();
    tidy.textContent = tidyUndo ? 'Undo tidy' : 'Tidy';
    invite.hidden = !usable.team;
    share.hidden = !locked || usable.team;
    lock.hidden = locked;
    copyFacilitator.hidden = !usable.facilitator;
    const offline = !canMutate(state);
    Object.values(this.dom).forEach((node) => {
      if (node instanceof HTMLButtonElement) node.disabled = offline;
    });
  }
}

// options: { send, onBoardState, links, copyInvite, copyFacilitator }
export function wireFacilitator(options) {
  const panel = new FacilitatorPanel(options);
  options.onBoardState((state, msg) => panel.update(state, msg));
  return panel;
}

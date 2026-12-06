// The facilitator's controls: Tidy board / Undo tidy in the toolbar, Invite or Share new
// link in the board header, the link items in Board options (Lock board or Issue new team
// link, Copy facilitator link, Regenerate facilitator link, Delete board), and Remove on
// Team rows. Invite shows whenever this browser holds a proven team link; Share new link
// only on a locked board without one. The server is the authority on the role; these are
// hidden from everyone else.
// Link secrets belong to the shell: `links()` says which links are proven current,
// copyInvite / copyFacilitator copy them, teamGen() is the generation a share must name,
// onStaleShare(linkGen) records the generations a `stale` refusal reports, and settled()
// resolves once every stored-link change so far has been written. Without linksSupported
// no link control shows.
import { canMutate, isFacilitator } from '../board-state.js';
import { linkControls } from '../model/links.js';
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
  name_mismatch: () => "That isn't the board's name",
  gone: () => 'That person has already been removed',
};
// A copy outside a click may be refused (Safari, iPad); Invite is shown by then, so it
// copies the same link inside its own click.
const SHARED = ['New team link copied', 'New team link ready. Press Invite to copy it.'];
const REGENERATED_UNCOPIED =
  'New facilitator link ready. Use Copy facilitator link in the Board options menu.';
const STALE_SHARE = 'Another facilitator just issued a new team link.';
const STALE_NEXT = {
  invite: 'Press Invite to copy it.',
  share: 'Ask them for it, or press Share new link to issue another.',
};
const LOCK = {
  title: 'Lock the board?',
  body: 'The current team link stops working. People already on the board stay. Share new link invites anyone still to join.',
  confirmLabel: 'Lock board',
};
const ISSUE = {
  title: 'Issue a new team link?',
  body: 'The current team link stops working.',
  confirmLabel: 'Issue new link',
};
const REGENERATE = {
  title: 'Regenerate the facilitator link?',
  body: 'The old facilitator link stops working, and any other facilitator becomes a team member.',
  confirmLabel: 'Regenerate',
};

const DELETE_BODY =
  "Everything on this board is deleted now, for everyone. This can't be undone. Type the board name to confirm.";

const $ = (id) => document.getElementById(id);

// Facilitator-only controls. One disabled or hidden while focused (a disconnect, or the
// reconnect after a demotion) drops focus to the page, so it moves to the board title.
const FACILITATOR_ONLY = [
  'facilitator-actions',
  'tidy-button',
  'timer-edit',
  'timer-form',
  'timer-controls',
];
const unusable = (node) => node.disabled || node.getClientRects().length === 0;

function keepFocusOnBoard() {
  document.addEventListener('focusout', (event) => {
    const { target } = event;
    if (event.relatedTarget || !FACILITATOR_ONLY.some((id) => $(id).contains(target))) return;
    queueMicrotask(() => {
      if (document.activeElement === document.body && unusable(target)) $('board-title').focus();
    });
  });
}

const dom = () => ({
  root: $('facilitator-actions'),
  tidy: $('tidy-button'),
  invite: $('invite-button'),
  share: $('share-button'),
  lock: $('lock-button'),
  issue: $('issue-link-button'),
  unsupported: $('links-unsupported'),
  copyFacilitator: $('copy-facilitator-button'),
  regenerate: $('regenerate-button'),
  deleteBoard: $('delete-board-button'),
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
    const { tidy, invite, share, lock, issue, copyFacilitator, regenerate, deleteBoard } = this.dom;
    tidy.addEventListener('click', () => {
      this.request(this.state.board.tidyUndo ? 'untidy' : 'tidy');
    });
    invite.addEventListener('click', () => this.copyInvite());
    share.addEventListener('click', () => this.share());
    lock.addEventListener('click', () => this.confirmed(LOCK, () => this.request('lock')));
    issue.addEventListener('click', () => this.confirmed(ISSUE, () => this.share()));
    copyFacilitator.addEventListener('click', () => {
      this.closeMenu();
      this.copyFacilitator();
    });
    regenerate.addEventListener('click', () =>
      this.confirmed(REGENERATE, () => this.request('regenerate_facilitator')),
    );
    deleteBoard.addEventListener('click', () => this.deleteNow());
  }

  async deleteNow() {
    this.closeMenu();
    const { name } = this.state.board;
    const typed = await confirmDialog({
      title: `Delete "${name}"?`,
      body: DELETE_BODY,
      confirmLabel: 'Delete board',
      typeToConfirm: name,
    });
    if (typed) this.request('delete_board', { confirmName: typed });
  }

  request(type, extra = {}) {
    this.pending.set(this.send({ type, ...extra }), type);
  }

  // Names the team generation at send time, so a confirm left open cannot send an old one.
  share() {
    this.request('share', { teamGen: this.teamGen() });
  }

  async confirmed(question, act) {
    this.closeMenu();
    if (await confirmDialog(question)) act();
  }

  // Remove on a Team row; the name reaches the dialog through textContent.
  async removePerson(person) {
    const open = this.state?.board?.locked
      ? ''
      : ' Anyone with the team link can still join. Lock the board to stop that.';
    const question = {
      title: `Remove ${person.name}?`,
      body: `${person.name} is disconnected and their link stops working. Their notes stay.${open}`,
      confirmLabel: 'Remove',
    };
    if (await confirmDialog(question)) {
      this.request('remove_participant', { participantId: person.id });
    }
  }

  closeMenu() {
    this.options.close();
  }

  update(state, msg) {
    this.state = state;
    this.answer(msg);
    this.refresh();
  }

  // The first reply carrying one of our refs settles it: a refusal shows why, a share or
  // regenerate copies the link once its `secrets` event is stored.
  answer(msg) {
    const type = msg.ref === undefined ? undefined : this.pending.get(msg.ref);
    if (type === undefined) return;
    this.pending.delete(msg.ref);
    if (msg.type === 'refused') this.refused(msg);
    else if (msg.type === 'secrets') this.issued(type);
  }

  refused(msg) {
    if (msg.code === 'stale') this.staleShare(msg.linkGen);
    else showToast((REFUSALS[msg.code] ?? REFUSALS.forbidden)(msg));
  }

  issued(type) {
    this.settled().then(() => {
      if (type === 'share') this.copyInvite(...SHARED);
      if (type === 'regenerate_facilitator') this.copyFacilitator(REGENERATED_UNCOPIED);
    });
  }

  // Share stays shown when no proven team link is held, and its next request names the
  // generation just learned.
  staleShare(linkGen) {
    this.onStaleShare(linkGen).then(() => {
      const next = this.links().team ? STALE_NEXT.invite : STALE_NEXT.share;
      showToast(`${STALE_SHARE} ${next}`);
    });
  }

  refresh() {
    const { state } = this;
    if (!state?.board) return;
    const shown = isFacilitator(state);
    const { root, tidy, lock, unsupported } = this.dom;
    root.hidden = !shown;
    tidy.hidden = !shown;
    if (!shown) this.closeMenu();
    const { locked, tidyUndo } = state.board;
    tidy.textContent = tidyUndo ? 'Undo tidy' : 'Tidy board';
    lock.hidden = locked;
    unsupported.hidden = this.linksSupported;
    const visible = linkControls({ supported: this.linksSupported, locked, usable: this.links() });
    for (const [name, show] of Object.entries(visible)) this.dom[name].hidden = !show;
    const offline = !canMutate(state);
    Object.values(this.dom).forEach((node) => {
      if (node instanceof HTMLButtonElement) node.disabled = offline;
    });
    this.options.setDisabled(offline);
  }
}

// options: { send, onBoardState, links, copyInvite, copyFacilitator, teamGen, onStaleShare,
//   settled, linksSupported, options } where options is the Board options handle.
export function wireFacilitator(options) {
  const panel = new FacilitatorPanel(options);
  keepFocusOnBoard();
  options.onBoardState((state, msg) => panel.update(state, msg));
  return panel;
}

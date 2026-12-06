// The one participant menu. A ⋯ on a Team row opens it beside that row; its one item,
// Remove, hands the person's id to onRemove. Rows are rebuilt on every team message, so the
// triggers are found by delegation and focus is carried across a rebuild.
import { moveFocus } from './menu.js';

const $ = (id) => document.getElementById(id);

const triggerFor = (id) =>
  [...$('team-list').querySelectorAll('.member-more')].find((b) => b.dataset.personId === id);

// That person's trigger, or the Team heading when they are no longer listed.
function focusPerson(id) {
  (triggerFor(id) ?? $('team-title')).focus();
}

// The menu sits in the Team panel, which scrolls as a drawer, so it is placed in the
// panel's content coordinates just below the trigger, right edges aligned.
function place(menu, trigger) {
  const panel = menu.offsetParent;
  const box = panel.getBoundingClientRect();
  const at = trigger.getBoundingClientRect();
  menu.style.top = `${at.bottom - box.top - panel.clientTop + panel.scrollTop + 4}px`;
  menu.style.right = `${box.right - at.right - panel.clientLeft}px`;
}

class TeamMenu {
  constructor(onRemove) {
    this.onRemove = onRemove;
    this.menu = $('team-menu');
    this.item = $('team-remove');
    this.owner = null;
  }

  wire() {
    const { menu, item } = this;
    const list = $('team-list');
    list.addEventListener('click', (event) => {
      const trigger = event.target.closest('.member-more');
      if (trigger) this.toggle(trigger);
    });
    list.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown' || !event.target.matches('.member-more')) return;
      event.preventDefault();
      this.open(event.target);
    });
    item.addEventListener('click', () => {
      const id = this.owner.dataset.personId;
      this.close();
      this.onRemove(id);
    });
    menu.addEventListener('keydown', (event) => this.key(event));
    document.addEventListener('pointerdown', (event) => {
      if (this.owner && !menu.contains(event.target) && !this.owner.contains(event.target)) {
        this.close();
      }
    });
  }

  toggle(trigger) {
    if (this.owner === trigger) this.close();
    else this.open(trigger);
  }

  open(trigger) {
    this.close();
    this.owner = trigger;
    const name = trigger.closest('.member').querySelector('.member-name').textContent;
    this.item.setAttribute('aria-label', `Remove ${name}`);
    this.menu.hidden = false;
    place(this.menu, trigger);
    trigger.setAttribute('aria-expanded', 'true');
    this.item.focus();
  }

  close() {
    const { owner } = this;
    this.menu.hidden = true;
    this.owner = null;
    owner?.setAttribute('aria-expanded', 'false');
    return owner;
  }

  // Escape stays here, so an open drawer around the menu does not close too. Tab moves on
  // from the trigger.
  key(event) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.stopPropagation();
      this.close()?.focus();
      return;
    }
    moveFocus(this.menu, event);
  }

  // The person whose trigger or menu holds focus, or null.
  held() {
    const active = document.activeElement;
    if (this.owner && this.menu.contains(active)) return this.owner.dataset.personId;
    return active?.matches('.member-more') ? active.dataset.personId : null;
  }
}

export function wireTeamMenu({ onRemove }) {
  const menu = new TeamMenu(onRemove);
  menu.wire();
  return {
    close: () => menu.close(),
    // Runs render(), which replaces the rows. An open menu closes; focus that was on a
    // trigger or in the menu goes to that person's new trigger, or to the Team heading if
    // they have gone. Focus anywhere else is not touched.
    rebuild(render) {
      const held = menu.held();
      menu.close();
      render();
      if (held !== null) focusPerson(held);
    },
    focusPerson,
  };
}

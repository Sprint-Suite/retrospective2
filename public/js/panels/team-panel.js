// The Team panel. From 1280 px it sits beside the board: its heading button hides it and
// Team in the board header brings it back. Narrower it is a non-modal drawer that starts
// closed; Team, the heading button or Escape closes it, returning focus to Team. Crossing
// the breakpoint resets it: expanded when wide, closed when narrow.
const WIDE = '(min-width: 1280px)';
const TOGGLE = {
  wide: { label: 'Hide team panel', glyph: '›' },
  narrow: { label: 'Close team panel', glyph: '×' },
};

const $ = (id) => document.getElementById(id);

class TeamPanel {
  constructor(onHide) {
    this.onHide = onHide;
    this.media = matchMedia(WIDE);
    this.aside = $('team-panel');
    this.toggle = $('team-toggle');
    this.open = $('team-open');
    this.title = $('team-title');
    this.shown = this.media.matches;
  }

  wire() {
    const { toggle, open, aside, media } = this;
    toggle.addEventListener('click', () => this.set(false, open));
    open.addEventListener('click', () => (this.shown ? this.set(false, open) : this.set(true)));
    aside.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || media.matches || !this.shown) return;
      event.stopPropagation();
      this.set(false, open);
    });
    media.addEventListener('change', () => this.reset());
    this.render();
  }

  render() {
    const { aside, toggle, open, shown } = this;
    const wide = this.media.matches;
    const { label, glyph } = TOGGLE[wide ? 'wide' : 'narrow'];
    aside.classList.toggle('is-drawer', !wide);
    aside.parentElement.classList.toggle('is-collapsed', !wide || !shown);
    aside.hidden = !shown;
    open.hidden = wide && shown;
    open.setAttribute('aria-expanded', String(shown));
    toggle.setAttribute('aria-expanded', String(shown));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    toggle.dataset.tip = label;
    toggle.firstElementChild.textContent = glyph;
    // The drawer starts below the board header, so Team and Board options stay reachable.
    const top = document.querySelector('.sh-banner').getBoundingClientRect().bottom;
    aside.style.setProperty('--drawer-top', `${Math.max(0, top)}px`);
    if (!shown) this.onHide();
  }

  set(shown, focus = this.title) {
    this.shown = shown;
    this.render();
    focus.focus();
  }

  // Focus on a control that the reset hides moves to the one that takes its place.
  reset() {
    const { aside, open, title } = this;
    const inside = aside.contains(document.activeElement);
    const onOpen = document.activeElement === open;
    this.shown = this.media.matches;
    const menuTrigger = this.onHide();
    this.render();
    if (inside && aside.hidden) open.focus();
    else if (onOpen && open.hidden) title.focus();
    else if (inside && menuTrigger) menuTrigger.focus();
  }
}

// onHide() runs whenever the panel is hidden or reset, so a menu inside it can close; it
// returns that menu's trigger if the menu was open.
export function wireTeamPanel({ onHide }) {
  const panel = new TeamPanel(onHide);
  panel.wire();
  return {
    refresh(onlineCount) {
      panel.open.textContent = `Team · ${onlineCount} online`;
    },
  };
}

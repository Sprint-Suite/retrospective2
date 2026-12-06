import { menuTarget } from '../model/menu-keys.js';

const itemsOf = (menu) =>
  [...menu.querySelectorAll('[role="menuitem"]')].filter((item) => !item.hidden && !item.disabled);

// Moves focus between the menu's items for a menu key; other keys pass through.
export function moveFocus(menu, event) {
  const items = itemsOf(menu);
  const target = menuTarget(event.key, items.indexOf(document.activeElement), items.length);
  if (target === null) return;
  event.preventDefault();
  items[target].focus();
}

// A banner button that opens a role="menu" popup. The button and the menu share a wrapper,
// with the items straight after the button in tab order. Opening focuses the first item;
// arrows, Home and End move between items; Escape closes and returns focus to the button;
// Tab closes and moves on from the button; a pointerdown outside the wrapper closes.
export function popupMenu(button, menu) {
  const isOpen = () => !menu.hidden;
  const set = (open) => {
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  const close = () => set(false);
  const open = () => {
    set(true);
    itemsOf(menu)[0]?.focus();
  };
  button.addEventListener('click', () => (isOpen() ? close() : open()));
  document.addEventListener('pointerdown', (event) => {
    if (!button.parentElement.contains(event.target)) close();
  });
  menu.parentElement.addEventListener('keydown', (event) => {
    if (!isOpen()) {
      if (event.target !== button || event.key !== 'ArrowDown') return;
      event.preventDefault();
      open();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      // Tab keeps its default, which then runs on from the button past the hidden items.
      // Escape stops here, so the board does not also refit.
      if (event.key === 'Escape') event.stopPropagation();
      close();
      button.focus();
    } else moveFocus(menu, event);
  });
  return { open, close, isOpen };
}

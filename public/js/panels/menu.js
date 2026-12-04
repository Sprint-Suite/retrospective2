// A banner button that opens a role="menu" popup. It closes on a pointerdown outside the
// button's wrapper, and on Escape, which returns focus to the button.
export function popupMenu(button, menu) {
  const set = (open) => {
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  const close = () => set(false);
  button.addEventListener('click', () => set(menu.hidden));
  document.addEventListener('pointerdown', (event) => {
    if (!button.parentElement.contains(event.target)) close();
  });
  menu.parentElement.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || menu.hidden) return;
    close();
    button.focus();
  });
  return { close };
}

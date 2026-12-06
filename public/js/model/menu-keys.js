// Which menu item a key moves focus to. index is -1 when no item has focus; the result is
// null when the key is not a menu key or the menu is empty.
export function menuTarget(key, index, count) {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowDown':
      return (index + 1) % count;
    case 'ArrowUp':
      return index <= 0 ? count - 1 : index - 1;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

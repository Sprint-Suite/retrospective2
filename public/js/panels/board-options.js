// The facilitator's one Board options menu. export.js and facilitator.js wire their own
// items and share this handle; neither calls popupMenu itself.
import { popupMenu } from './menu.js';

const canFocus = (node) => !node.disabled && node.getClientRects().length > 0;

export function wireBoardOptions() {
  const button = document.getElementById('board-options-button');
  const menu = popupMenu(button, document.getElementById('board-options-menu'));
  const wrapper = button.parentElement;

  // Focus inside the menu would be lost to the page when it hides, so it goes back to the
  // trigger, or to the board title when the trigger is disabled or hidden.
  function close() {
    const hadFocus = wrapper.contains(document.activeElement);
    menu.close();
    if (!hadFocus) return;
    if (canFocus(button)) button.focus();
    else document.getElementById('board-title').focus();
  }

  return {
    close,
    setDisabled(disabled) {
      button.disabled = disabled;
      if (disabled) close();
    },
  };
}

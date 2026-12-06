// The HTML column headers above the stage, and the "Add to…" menu on the global Add note.
import { BOARD } from '../board-state.js';
import { scaleOf, toScreen } from '../model/view.js';
import { moveFocus } from '../panels/menu.js';
import { COLUMN_TITLES } from './columns.js';
import { addControlState } from './tool.js';

const ACTIONS_COLUMN = 3;

function element(tag, className, textContent = '') {
  return Object.assign(document.createElement(tag), { className, textContent });
}

function addButton(index) {
  const noun = index === ACTIONS_COLUMN ? 'action' : 'note';
  const made = element('button', 'cv-colhead__add');
  const name = `Add ${noun} to ${COLUMN_TITLES[index]}`;
  made.type = 'button';
  made.setAttribute('aria-label', name);
  made.dataset.tip = name;
  const icon = element('span', 'cv-colhead__icon', '+');
  icon.setAttribute('aria-hidden', 'true');
  made.append(icon, element('span', 'cv-colhead__label', ` Add ${noun}`));
  return made;
}

function expandButton(index) {
  const name = `Expand ${COLUMN_TITLES[index]}`;
  const made = element('button', 'cv-colhead__expand', '⤢');
  made.type = 'button';
  made.setAttribute('aria-label', name);
  made.dataset.tip = name;
  return made;
}

function header(index, { onAdd, onExpand }) {
  const root = element('div', 'cv-colhead');
  const add = addButton(index);
  const expand = expandButton(index);
  add.addEventListener('click', () => onAdd(index, add));
  expand.addEventListener('click', () => onExpand(index));
  root.append(element('h2', 'cv-colhead__title', COLUMN_TITLES[index]), add, expand);
  return { root, add };
}

// onAdd(index, button) starts a draft in column index; online() and canAdd() decide, as for
// the Note tool, whether the add buttons are enabled.
export function wireColumnHeaders({ root, stage, onAdd, onExpand, online, canAdd }) {
  const heads = COLUMN_TITLES.map((_, index) => header(index, { onAdd, onExpand }));
  root.append(...heads.map((head) => head.root));
  const position = (view) => {
    const width = BOARD.columnWidth * scaleOf(view);
    heads.forEach((head, index) => {
      const left = toScreen(view, { x: index * BOARD.columnWidth, y: 0 }).x;
      Object.assign(head.root.style, { left: `${left}px`, width: `${width}px` });
    });
  };
  stage.onViewChange(position);
  position(stage.getView());
  const refresh = () => {
    const { disabled, title } = addControlState(online(), canAdd());
    heads.forEach(({ add }) => Object.assign(add, { disabled, title }));
  };
  refresh();
  return {
    refresh,
    titles: () => heads.map((head) => head.root.querySelector('h2').textContent),
  };
}

// The menu under the Note tool's button. The tool opens it when armed from the keyboard;
// choosing column i runs onChoose(i); Escape runs onEscape.
export function wireAddMenu({ button, menu, onChoose, onEscape }) {
  const set = (open) => {
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  const close = () => set(false);
  menu.querySelectorAll('[role="menuitem"]').forEach((item, index) => {
    item.addEventListener('click', () => onChoose(index));
  });
  document.addEventListener('pointerdown', (event) => {
    if (!button.parentElement.contains(event.target)) close();
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onEscape();
    } else if (event.key === 'Tab') {
      close();
      button.focus();
    } else moveFocus(menu, event);
  });
  return {
    open() {
      set(true);
      menu.querySelector('[role="menuitem"]').focus();
    },
    close,
    isOpen: () => !menu.hidden,
  };
}

# Board layout redesign (story 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Re-arrange the board page into board header, toolbar, canvas, zoom footer and a
collapsible Team panel, without changing server, protocol, permissions or canvas drawing.

**Architecture:** Keep element ids and panel modules. Markup moves in `public/board.html`;
new layout CSS lives in `public/css/layout.css`. Two small new controllers own shared
popups (`panels/board-options.js`, `panels/team-menu.js`); one owns the Team panel state
(`panels/team-panel.js`). Pure decisions (menu key targets, zoom label) live in
`public/js/model/` with `node:test` unit tests; DOM behaviour is pinned by Playwright.

**Tech Stack:** vanilla ES modules, Konva (untouched), CSS Grid, `node:test`, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-06-board-layout-design.md` (decisions 1–12 are
binding). Brief and mock-up sit beside it.

## Global Constraints

- Front-end only. Do not touch `server*`, `lib/`, the WebSocket message shapes, or any
  `public/js/canvas/*` file except `toolbar.js`.
- Do not edit `public/css/instrument-core.css` (synced from the suite; a drift test
  checks it). Use its tokens (`--lp-accent`, `--lp-deep`, `--lp-border`, `--lp-surface`,
  `--lp-muted`, …).
- All user text via `textContent` / `el()` from `public/js/ui.js`. Never `innerHTML`.
- Thresholds: function ≤ 30 lines, cyclomatic ≤ 10, ≤ 4 params, file ≤ 400 lines,
  duplication < 3%. No inline lint disables.
- Gate: `npm run verify` must pass. E2E: `npm run test:e2e` must pass (Playwright on port
  3101; files run one at a time; a full run takes several minutes, so run single files
  with `npx playwright test tests/e2e/<file>` while iterating).
- Accessible names that stay: "Start timer", "Pause timer", "Reset timer", "Add one
  minute", "Mute the timer chime", "Zoom out", "Zoom in". New names: "Add note" (button
  text "+ Add note", the plus `aria-hidden`), "Board options", "Fit to board", "Tidy
  board" / "Undo tidy", "Hide team panel", "Team · N online", "Actions for <name>",
  menu item "Remove <name>".
- Main controls about 44 px high; 8 px gaps inside a group, 24 px between groups.
- Comments: only what the next editor needs. No ticket or review-round narrative.

## Review Focus

1. A facilitator demoted (another regenerated the link) while Board options or a
   participant menu is open: the menu must close and focus must land somewhere visible.
2. Disconnect while Board options is open: trigger disables, the menu closes, nothing
   sends.
3. Window resized across 1280 px with the drawer open and focus inside it.
4. Tab out of an open menu: menu closes and focus moves to the next control after the
   trigger, not to the page start.
5. A member (non-facilitator) at 390 px: Add note, timer clock, bell and Team all
   reachable; no facilitator control visible.

---

### Task 1: Menu keyboard support

**Files:**
- Create: `public/js/model/menu-keys.js`, `tests/menu-keys.test.js`
- Modify: `public/js/panels/menu.js`

**Interfaces:**
- Produces: `menuTarget(key: string, index: number, count: number): number | null` —
  index of the item to focus, or null when the key is not a menu key. `index` is -1 when
  focus is on no item. ArrowDown/ArrowUp wrap; Home → 0; End → count-1; count 0 → null.
- Produces: `popupMenu(button, menu)` keeps its signature and `{ close }` return, and adds
  `open()` and `isOpen()`. Behaviour: opening (click, or Enter/Space/ArrowDown on the
  trigger) focuses the first visible enabled `[role="menuitem"]`; ArrowUp/Down/Home/End
  move per `menuTarget` over visible enabled items; Escape closes and focuses the
  trigger; Tab closes without preventing default (focus continues to the next control
  after the trigger in DOM order — items sit right after the trigger in the DOM, so
  leaving `Tab` default from the last item reaches the next control; from earlier items,
  move focus to the trigger first, then let Tab proceed); a pointerdown outside closes.
  `popupMenu` registers its document listener once per call; callers call it once.

- [ ] **Step 1: Write failing tests** in `tests/menu-keys.test.js` (CommonJS, dynamic
  `import()` like `tests/view.test.js`):
  `menuTarget('ArrowDown', 2, 3) === 0`, `menuTarget('ArrowUp', 0, 3) === 2`,
  `menuTarget('ArrowDown', -1, 3) === 0`, `menuTarget('ArrowUp', -1, 3) === 2`,
  `menuTarget('Home', 1, 3) === 0`, `menuTarget('End', 0, 3) === 2`,
  `menuTarget('a', 0, 3) === null`, `menuTarget('ArrowDown', 0, 0) === null`.
- [ ] **Step 2:** `node --test tests/menu-keys.test.js` → FAIL (module missing).
- [ ] **Step 3:** Implement `model/menu-keys.js`; extend `panels/menu.js`.
- [ ] **Step 4:** `node --test tests/menu-keys.test.js` → PASS; `npm run verify` → PASS;
  `npx playwright test tests/e2e/export.spec.js tests/e2e/delete-board.spec.js` → PASS
  (existing menus still work).
- [ ] **Step 5: Commit** `feat(menu): arrow, Home/End and Tab keys for popup menus`.

### Task 2: Board header and the Board options menu

**Files:**
- Create: `public/js/panels/board-options.js`, `public/css/layout.css`,
  `tests/e2e/board-layout.spec.js`
- Modify: `public/board.html`, `public/js/panels/export.js`,
  `public/js/panels/facilitator.js`, `public/js/board-shell.js`,
  `tests/e2e/helpers/boards.js` (`menuItem` opens "Board options"),
  `tests/e2e/export.spec.js`, `tests/e2e/delete-board.spec.js`,
  `tests/e2e/board-links.spec.js`

**Interfaces:**
- Consumes: `popupMenu` from Task 1.
- Produces: `wireBoardOptions(): { close(): void, setDisabled(disabled: boolean): void }`
  — calls `popupMenu` once on `#board-options-button` / `#board-options-menu`.
  `wireExport({ send, onBoardState, options })` and `wireFacilitator({ ..., options })`
  receive that handle and call `options.close()` instead of their own menus' `close`.
  The trigger is disabled (and the menu closed) when `!canMutate(state)`; facilitator.js
  does this in `refresh()`, since it already runs on every board state.
- Markup: `#board-options-menu` (role="menu") contains, in order, the four export items
  (keep `data-format` buttons and `#confluence-button`), a `<hr role="separator">`, then
  `#lock-button`, `#issue-link-button`, `#copy-facilitator-button`, `#regenerate-button`,
  a separator, then `#delete-board-button`. `#export-button`, `#export-menu`,
  `#more-button`, `#more-menu` are removed.
- Board header (`.sh-banner`): left = title + expiry; right (`#facilitator-actions`,
  still hidden for members) = `#links-unsupported`, `#invite-button`, `#share-button`,
  Board options (⋯, `aria-label="Board options"`, `data-tip="Board options"`). A rule
  below the header (border-bottom). `#tidy-button` and the timer leave the header (they
  move into the toolbar in Task 3; for this task leave them where they are if moving them
  now would break Task 3's tests — Task 3 owns their final position).
- Load `layout.css` after `facilitator.css` in `board.html`.
- Update any toast copy that says "⋯ menu" to "Board options menu"
  (`REGENERATED_UNCOPIED` in facilitator.js).

- [ ] **Step 1: Write failing e2e** in `tests/e2e/board-layout.spec.js`:
  - "Board options holds the export items, the link items and a separated Delete": as
    facilitator open "Board options"; expect menuitems in order Download CSV, Download
    activity CSV, Download JSON, Copy for Confluence, Lock board, Copy facilitator link
    (if shown), Regenerate facilitator link, Delete board…; expect a separator
    immediately before Delete board….
  - "arrow keys move through Board options and Escape returns to the trigger":
    focus trigger, Enter → first item focused; ArrowUp → Delete board… focused; Escape →
    trigger focused, menu hidden.
  - "a member sees no Board options or Invite".
- [ ] **Step 2:** run the spec → FAIL.
- [ ] **Step 3:** Implement; update the existing e2e specs/helpers that named "Export" or
  "More facilitator actions".
- [ ] **Step 4:** `npx playwright test tests/e2e/board-layout.spec.js tests/e2e/export.spec.js tests/e2e/delete-board.spec.js tests/e2e/board-links.spec.js tests/e2e/board-facilitator.spec.js` → PASS; `npm run verify` → PASS.
- [ ] **Step 5: Commit** `feat(board): board header with one Board options menu`.

### Task 3: Toolbar, timer group, Tidy and the zoom footer

**Files:**
- Create: `public/js/model/zoom-label.js`, `tests/zoom-label.test.js`
- Modify: `public/board.html`, `public/css/layout.css`, `public/css/canvas.css` (remove
  slider rule), `public/js/canvas/toolbar.js`, `public/js/panels/timer.js`,
  `public/js/panels/facilitator.js`, `tests/e2e/board-layout.spec.js`, and every e2e spec
  naming `'Note'` (`board-retro`, `board-canvas`, `board-touch`, `export`,
  `board-activity` uses `#note-tool` and may stay) or `'Tidy'` (`board-facilitator`).

**Interfaces:**
- Produces: `zoomLabel(zoom: number): string` → `${Math.round(zoom * 100)}%`
  (`zoomLabel(1) === '100%'`, `zoomLabel(1.2) === '120%'`, `zoomLabel(0.5) === '50%'`,
  `zoomLabel(1 / 1.2) === '83%'`).
- Markup, inside `.sh-grid`'s first cell (a new `.sh-work` column wrapping toolbar,
  `#board-canvas` and footer):
  - `.sh-toolbar` with three groups: `.sh-toolbar__add` holding `#note-tool`
    (`class="lp-btn-primary"`, content `<span aria-hidden="true">+</span> Add note`, keep
    `aria-pressed` and `disabled`); `.sh-toolbar__timer` holding the existing `#timer`
    block (all ids kept); `.sh-toolbar__tidy` holding `#tidy-button`.
  - `#board-canvas` keeps `#board-stage` and `.cv-note`; `.cv-tools` is removed.
  - `.sh-boardfoot` after the canvas, right-aligned: `#zoom-out` (−, aria-label "Zoom
    out"), `<output id="zoom-level" aria-label="Zoom level">100%</output>`, `#zoom-in`
    (+, "Zoom in"), `#zoom-fit` text "Fit to board". `#zoom-slider` is removed.
- `toolbar.js`: drop the slider; `onViewChange` writes `zoomLabel(view.zoom)` to
  `#zoom-level`.
- `timer.js` `paint`: toggle shows "▶ Start" / "⏸ Pause" text (icon in an
  `aria-hidden` span), aria-label unchanged; `#timer-add` shows "+1 min"; reset ↺ stays
  icon-only with `title` and `data-tip` "Reset timer"; mute keeps its glyph and gets
  `title`/`data-tip` "Mute the timer chime" / "Unmute the timer chime" in
  `renderMute`, aria-label stays "Mute the timer chime" with `aria-pressed`.
- `facilitator.js`: tidy text "Tidy board" / "Undo tidy"; `tidy.hidden = !shown`
  (it now lives outside `#facilitator-actions`).
- CSS: Start/Pause and Tidy get a `min-width` that fits the longer label, so the
  change moves nothing. The timer container uses a light accent tint, 8 px gaps,
  rounded, no heavy shadow. `.cv` height accounts for toolbar + footer
  (no page scroll at 1440×900). Tooltip: `[data-tip]` shows a small label on
  `:hover` and `:focus-visible` via `::after` (positioned so it never clips at the
  viewport top).

- [ ] **Step 1: Failing tests.** Unit: `tests/zoom-label.test.js` with the four values
  above. E2E in `board-layout.spec.js`:
  - "zoom level reads 100%, rises to 120% on Zoom in and returns to 100% on Fit to board".
  - "Start/Pause and Tidy/Undo tidy keep their position": compare `boundingBox()` x/width
    of the toggle before and after Start, and of Tidy board before and after a tidy
    (needs two notes in different spots; reuse the pattern in `board-facilitator.spec.js`
    around its Tidy test).
  - "toolbar order is Add note, timer, Tidy board, left to right" (x positions
    increasing).
  - "the only lp-btn-primary visible on the board view is Add note".
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement; rename `'Note'` → `'Add note'` and `'Tidy'` → `'Tidy board'`
  in existing specs.
- [ ] **Step 4:** `npm run verify` → PASS; `npx playwright test tests/e2e/board-layout.spec.js tests/e2e/board-facilitator.spec.js tests/e2e/board-canvas.spec.js tests/e2e/board-retro.spec.js tests/e2e/board-touch.spec.js tests/e2e/export.spec.js tests/e2e/board-activity.spec.js` → PASS.
- [ ] **Step 5: Commit** `feat(board): toolbar with Add note, timer group and Tidy; zoom footer`.

### Task 4: Team panel — collapse, drawer, participant menu, offline text

**Files:**
- Create: `public/js/panels/team-panel.js`, `public/js/panels/team-menu.js`
- Modify: `public/board.html`, `public/css/layout.css`, `public/js/board-view.js`,
  `public/js/board-shell.js`, `tests/e2e/board-layout.spec.js`,
  `tests/e2e/board-facilitator.spec.js`

**Interfaces:**
- Consumes: `popupMenu` (Task 1) is NOT used per row; `team-menu.js` owns one
  `#team-menu` element (role="menu", one item `#team-remove`) and handles open/close,
  keys (via `menuTarget`), Escape and outside pointerdown itself, wired once.
- Produces:
  - `wireTeamMenu({ onRemove(personId: string): void }): { rebuilt(team, me): void, close(): void }`.
    Rows carry `button.member-more[data-person-id]` (aria-label "Actions for <name>",
    `aria-haspopup="menu"`, `aria-expanded`, `data-tip`). A click on one opens
    `#team-menu` positioned beside it, item label "Remove", aria-label "Remove <name>".
    `rebuilt` is called by `renderTeam` after replacing rows: it closes the menu; if focus
    was inside the menu or on a `.member-more` before the rebuild, focus goes to that
    person's new trigger, else to `#team-title` (`tabindex="-1"`); otherwise focus is not
    touched.
  - `board-view.js` `renderTeam(team, me, canRemove: boolean)` renders the ⋯ trigger
    instead of the Remove button where Remove showed before; the role line reads
    "Facilitator" / "Team Member", plus " · Offline" for offline members (visible text).
    `team-count` stays "N online".
  - `facilitator.js` `removePerson(person)` keeps its dialog; after the dialog closes,
    focus goes to that person's trigger if present, else `#team-title`.
  - `wireTeamPanel(): { refresh(onlineCount: number): void }` in `team-panel.js`:
    - `matchMedia('(min-width: 1280px)')`. Wide: panel shown unless collapsed; heading
      button `#team-toggle` ("Hide team panel", `aria-expanded="true"`) collapses;
      collapsed shows `#team-open` in the board header (text "Team · N online",
      `aria-expanded="false"`, `aria-controls` the aside). Narrow: aside is a drawer
      (`.is-drawer`), closed by default; `#team-open` always shown; opening sets
      `aria-expanded="true"` on it and moves focus to `#team-title`; closing by
      `#team-toggle` (label "Close team panel"), `#team-open` or Escape (keydown on the
      aside) returns focus to `#team-open`.
    - Crossing the breakpoint resets: wide → expanded; narrow → drawer closed. If focus
      was inside the aside and the aside is now hidden, focus `#team-open`.
    - `#team-open` sits in the board header outside `#facilitator-actions` (members use
      it too).
  - A role change that removes the facilitator controls (demotion) calls
    `teamMenu.close()`; if focus was in the menu it goes to `#team-title`.
- CSS: wide grid `minmax(0,1fr) 280px`, collapsed `minmax(0,1fr)`. Drawer: fixed, right
  0, below the global header, width min(360px, 100vw) (100vw under 768 px),
  `max-height` to the viewport bottom, `overflow-y: auto`, sticky heading, white,
  shadow. The Activity list keeps its own scroll.

- [ ] **Step 1: Failing e2e** in `board-layout.spec.js`:
  - "at 1440 px Hide team panel collapses the panel, the board widens, and Team brings it
    back" (stage width grows; `#team-open` focused after collapse? — focus goes to
    `#team-open` after hiding, since the heading button disappears).
  - "at 1024 px the Team drawer opens from Team, Escape closes it and focus returns to
    Team".
  - "at 390×640 the drawer scrolls and its close button stays visible" (seed ~12 members
    via `joinByLink` from `helpers/wsClient.js`; scroll the drawer to the bottom; close
    button `toBeInViewport()`).
  - "Remove is in the participant ⋯ menu and still confirms" (replaces the old Remove
    button checks in `board-facilitator.spec.js`: open "Actions for Ben", menuitem
    "Remove Ben", dialog "Remove Ben?").
  - "a join while the participant menu is open closes it and returns focus to the same
    trigger".
  - "an offline member reads Offline" (close the member's context; expect the row text
    to contain "Offline").
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run verify` → PASS; full `npm run test:e2e` → PASS.
- [ ] **Step 5: Commit** `feat(board): collapsible Team panel and drawer; participant menu; offline text`.

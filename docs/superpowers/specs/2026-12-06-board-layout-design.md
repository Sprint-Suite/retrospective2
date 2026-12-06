# Board layout redesign, story 1 — design

Brief: [2026-12-06-board-ui-ux-handoff.md](2026-12-06-board-ui-ux-handoff.md), mock-up
[2026-12-06-board-ui-ux-mockup.png](2026-12-06-board-ui-ux-mockup.png).

## Intent

Make adding a note obvious, group related controls, and give the board page more visual
order. The board itself (Konva canvas) and everything the server does stay as they are.

## Split (David, 2026-12-06)

The brief is delivered as two stories. **This is story 1, layout.** It is front-end only:
HTML, CSS and the panel modules that wire the controls. No server, protocol, permission
or canvas-drawing change.

**Story 2, note creation** (not here): per-column "+ Add note" / "+ Add action" controls
and named expand controls in the column headers, keyboard placement for the global Add
note, and not leaving an empty note when the editor is cancelled. The column headers are
drawn on the canvas, so those need an HTML layer kept in step with zoom and pan, and the
empty-note fix touches the WebSocket protocol, which is this repo's security boundary.

## Goals

The desktop page, top to bottom:

```
┌ Sprintretro ◆                                                         ● Live ┐  global header (unchanged)
│ Board title                                         [Invite] [⋯ Board options]│  board header
│ Deleted automatically on …                                                    │
├───────────────────────────────────────────────────────────────┬───────────────┤
│ [+ Add note]     ( ⏱ 05:00 [▶ Start] [+1 min] [↺] [🔔] )   [Tidy board] │ Team    ⌄ 2 online
│ ┌───────────────────── canvas (unchanged) ─────────────────┐ │ David (You)   │
│ │                                                           │ │ Facilitator   │
│ └───────────────────────────────────────────────────────────┘ │ Peter     [⋯] │
│                                   [−] 100% [+] [Fit to board] │ Activity …    │
└───────────────────────────────────────────────────────────────┴───────────────┘
```

- **Board header.** Title prominent, deletion date muted beneath it. On the right, the
  existing Invite / Share new link button and one **Board options** menu (⋯, accessible
  name "Board options"). The menu holds every item from today's Export menu and today's ⋯
  menu: routine items first, then a separator, then **Delete board…** on its own. Every
  item keeps its handler, its confirm dialog and its visibility rule.
- **Toolbar**, spanning the board area only, three groups spaced apart:
  - left: **+ Add note**, the only filled primary button on the page. It is today's Note
    tool (same id, same `aria-pressed` arm / click-to-place behaviour), relabelled.
  - centre: the timer in one lightly tinted container, in order: clock icon and time;
    Start / Pause as text plus icon; **+1 min** (the action adds exactly 60 s); Reset as a
    quiet icon button; the bell. Start and Pause share a fixed width so the label change
    moves nothing.
  - right: **Tidy board** / **Undo tidy** as an outlined button, with a fixed minimum
    width so the label change moves nothing.
- **Board footer**, below the canvas and outside it: **Zoom out**, the zoom percentage,
  **Zoom in**, **Fit to board**. The slider goes.
- **Team sidebar**, about 280 px, beside the board area and starting below the board
  header. A collapse control in its heading; collapsed, the board takes the full width and
  a **Team** button in the board header brings the panel back.
- **Participants.** Remove moves into a ⋯ menu on the participant's row. Offline members
  show the word "Offline" beside their role, not only the faded row.

## Non-goals

- Anything in story 2 (above).
- Changing note sizes, colours, the packing/tidy algorithm, or what the canvas draws.
- Persisting the sidebar's collapsed state between visits.
- Any new permission. Members still see the timer clock and bell only; Invite, Board
  options, Tidy and participant menus stay facilitator-only, as today.

## Anti-goals

- A control that moves when its label changes (Start/Pause, Tidy/Undo tidy).
- Controls covering notes or drop targets.
- The whole page scrolling sideways at narrow widths.
- A lost action: every control on today's page must still be reachable, at every width.

## Decisions (mine, under autopilot)

1. **"+ Add note" keeps click-to-place.** The brief asks for a keyboard placement path for
   the global button; that, and per-column add, are story 2. Until then the destination is
   shown the way it is today: the ghost note follows the pointer and its column highlights.
2. **One "Board options" menu replaces Export and ⋯.** Both are facilitator-only today,
   so merging changes no permission. Order: Download CSV, Download activity CSV, Download
   JSON, Copy for Confluence, separator, Lock board / Issue new team link, Copy facilitator
   link, Regenerate facilitator link, separator, Delete board…. **One owner:** a new
   `panels/board-options.js` calls `popupMenu` once for the single trigger and menu, and
   hands the same `{ close }` handle to `export.js` and `facilitator.js`, which keep
   wiring and showing/hiding their own items. Neither calls `popupMenu` itself any more.
   The trigger is disabled whenever the board can't be changed (`!canMutate`), which is
   when each panel disables its buttons today; item visibility rules are unchanged; a
   role change hides the whole facilitator area and closes the menu, as today.
3. **The bell is the local chime mute**, as today: it changes whether this browser plays
   the end-of-timer sound and nothing else. It keeps `aria-pressed` and gains a tooltip:
   "Mute the timer chime" / "Unmute the timer chime".
4. **Timer button text.** Start/Pause show "▶ Start" / "⏸ Pause"; the accessible names
   stay "Start timer" / "Pause timer". Reset keeps "Reset timer" and gains a tooltip. +1
   min's accessible name stays "Add one minute".
5. **Zoom percentage is `zoom × 100`, as the slider showed.** 100% means "the board fits
   the width", because zoom is relative to the fit scale (`model/view.js`). It is shown in
   an `<output>` and is updated by every view change, so Fit to board updates it. Limits
   (50–300%) and the ×1.2 step are unchanged.
6. **Sidebar collapse and the drawer are one control.**
   - At 1280 px and wider the panel sits beside the board. Its heading has a button
     ("Hide team panel", `aria-expanded="true"`). Collapsed, the panel is hidden and a
     **Team** button appears in the board header, `aria-expanded="false"`, labelled with the
     online count ("Team · 2 online").
   - From 768 to 1279 px the panel is a drawer that starts closed, opened by the same
     **Team** button and closed by its heading button, the Team button, or Escape while focus
     is inside it; focus returns to the Team button. With focus elsewhere, Escape belongs to
     the focused control or the board. Below 768 px the drawer is full width.
   - **The drawer is non-modal** (no focus trap). Opening it moves focus into the drawer;
     closing it returns focus to the Team button. In DOM order the panel follows the board.
     It starts below the board header, is height-bounded to the viewport and scrolls
     inside; its heading with the close button is sticky, so closing is reachable at any
     height.
   - **Crossing 1280 px** resets the state: going wide shows the panel expanded; going
     narrow starts with the drawer closed. Focus inside the panel moves to the Team button
     if the panel disappears.
   - The canvas refits when its container resizes (`ResizeObserver` in
     `canvas/stage.js`), so no canvas code changes.
   - **Departure from the brief:** an open drawer covers the right edge of the board. The
     brief's AC says controls must not obscure notes. It happens only while the user has
     chosen to open the drawer, and the PR reports it as a departure.
7. **Participant ⋯ menu.** One shared menu element, owned by a new
   `panels/team-menu.js` and wired once with delegation on `#team-list`, so rebuilding
   rows adds no listeners. The trigger's accessible name is "Actions for <name>"; the
   item reads "Remove" with the accessible name "Remove <name>" and opens the existing
   confirm dialog. The ⋯ shows only where Remove shows today (a facilitator, on every row
   but their own).
   - `renderTeam` rebuilds every row on each team message. An open menu closes then.
     **Focus moves only if it was inside the menu or on a ⋯ trigger** at the moment of the
     rebuild: to the same person's new trigger, or to the Team heading (made focusable
     with `tabindex="-1"`) if they've gone. Focus elsewhere, including in an open confirm
     dialog, is never touched.
   - When the confirm dialog closes, focus returns to that person's trigger if they're
     still listed, else to the Team heading.
8. **Menu keyboard support.** `panels/menu.js` gains the menu-button keys for every menu
   that uses it: opening focuses the first visible item; ArrowDown/ArrowUp move between
   visible items and wrap; Home/End go to the ends; Escape closes and returns focus to the
   trigger (as today); Tab closes the menu.
9. **The timer length form behaves as today.** Clicking the time (facilitator) swaps it
   for the input, Set and the inline error inside the timer container. Neighbouring
   controls may shift while that form is open; the no-movement rule covers label changes
   (Start/Pause, Tidy/Undo tidy), and the existing e2e check that the error never covers
   Start stays.
10. **Below 768 px** the toolbar groups stack: Add note and Tidy share the first row, the
   timer takes the second and may wrap; nothing is clipped. The canvas already handles
   its own horizontal pan, so the page does not scroll sideways.
11. **Visual tokens.** Reuse `instrument-core.css` tokens (do not edit that file; it is
   synced from the suite). 44 px main controls, 8 px within groups, 24 px between groups.
   Focus rings use the existing `:focus-visible` style.
12. **Tooltips.** Icon-only buttons (Reset, bell, Zoom out/in, the ⋯ triggers) get a
    `title` and keep their `aria-label`. Native `title` doesn't show on keyboard focus,
    so they also get a small CSS tooltip that shows on `:hover` and `:focus-visible`,
    drawn from a `data-tip` attribute.

## Approaches considered

1. **Re-arrange the existing DOM and CSS, keep ids and handlers (chosen).** Panels keep
   working through their ids; the work is mostly markup, CSS Grid and a few labels.
   Cheapest, and existing e2e tests keep pinning behaviour.
2. **Rebuild the shell as components.** Rejected: the brief says not to replace the
   architecture, and nothing here needs it.
3. **Put the zoom controls on the canvas.** Rejected: the brief wants them outside the
   note surface.

## Constraints

- Gate: `npm run verify` (eslint, prettier, c8 + `node --test`, jscpd 3%). E2E:
  `npm run test:e2e` (Playwright, port 3101). Both must pass.
- Standard thresholds: 30-line functions, cyclomatic 10, 4 parameters, 400-line files.
  `board.css` is 873 lines today; new layout CSS goes in a new `public/css/layout.css`.
- All user text through `textContent`, as `board-view.js` does today.
- Existing e2e tests that name changed controls are updated to the new names
  (Note → "+ Add note", Export / "More facilitator actions" → "Board options", Remove
  button → participant menu item, Tidy → "Tidy board").

## Left to the builder

- Exact CSS. Check the result at 1440, 1024 and 390 px wide, with a long board title,
  many notes and an empty board.
- Test shape. Add e2e coverage for: Board options contents and the separated Delete;
  the zoom percentage after Zoom in and after Fit to board; sidebar collapse at 1440; the
  drawer at 1024 and at 390 × 640 (opens, scrolls with a long team list and Activity, the
  close button stays reachable, Escape closes, focus returns to Team); the participant
  menu Remove flow, including a second person joining while the menu is open; arrow keys
  in Board options; "Offline" text; Start/Pause and Tidy/Undo tidy not moving
  (bounding boxes equal before and after).

# Board note creation (story 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Per-column add controls, a keyboard path for the global Add note, and new notes that exist only as a local draft until saved.

**Architecture:** `create` gains optional `text`, written in the same commit, with no lease. The client editor model gains a draft state (`itemId: null`). The overlay paints a draft rectangle and shows Save/Cancel. An HTML column-header strip above the stage replaces the canvas titles and expand glyph.

**Tech Stack:** CommonJS Node server, zod 4, better-sqlite3, `node --test`; browser ES modules with Konva; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-06-board-note-creation-design.md`. Read it in full; it is the authority where this plan is silent.

## Global Constraints

- Gate: `npm run verify` (eslint, prettier, c8 node tests, jscpd < 3%). Full e2e: `npx playwright test`.
- Thresholds: functions ≤ 30 lines, cyclomatic ≤ 10, cognitive ≤ 15, ≤ 4 params, files ≤ 400 lines. No inline eslint disables.
- Comments say what a reader needs now. No ticket keys, no history.
- `create.text`: `z.string().min(1).max(500).optional()`. Without `text`, `create` is byte-for-byte today's behaviour.
- Creation rights are unchanged: any admitted participant, including on a locked board.
- Draft copy: notice after an ambiguous disconnect is exactly "You were disconnected while adding this. Check the board before saving again." Other create refusals: `board_full` → the existing `FULL_MESSAGE`; any other code → "The note could not be added; copy your text".
- Accessible names: "Add note to Keep Doing", "Add note to Stop Doing", "Add note to Start Doing", "Add action to Actions"; "Expand Keep Doing" … "Expand Actions". Visible labels "+ Add note" / "+ Add action".
- Slot grid: two across, x = column·400 + 13 + (i % 2)·194, y = 72 + ⌊i/2⌋·146, size 180×130; when no slot is free, x = column·400 + 13, y = min(lowest + 16, 24000 − 130).

## Review Focus

1. A pending draft create while the socket drops: after welcome the draft stays, with the notice, and blur/Esc send nothing (Task 2 unit tests, Task 3 e2e).
2. Cancel pressed by touch, keyboard Tab+Enter and mouse with typed text: no `create` sent (Task 3 e2e).
3. Opening a second draft or a note edit while a typed draft is open: refused with `BUSY_MESSAGE`, draft kept (Task 2 unit test).
4. A stale pre-deploy tab sending no-text `create`: lease and `editing` exactly as before (Task 1 test).
5. Zoomed out so far that a column is ~100 px: header controls stay operable and do not overlap (Task 4 e2e at zoom min).

---

### Task 1: Server: `create` with text

**Files:**
- Modify: `schemas/ws.js` (the `placed('create', …)` entry), `lib/items.js` (`createItem`), `lib/ws/itemRoutes.js` (`create`, `announceCreated`)
- Test: `tests/ws-items.test.js`, `tests/ws-schemas.test.js`, `tests/items.test.js`

**Interfaces:**
- Produces: wire `{ type:'create', kind, x, y, w, h, text?, ref? }`. With `text`, the creator receives `item_created` (item.text = text, version 0) followed by activity and **no** `editing`, and no edit lease is held. `items.createItem(db, { boardId, kind, authorId, geometry, now, text })` with `text` defaulting to `''`.

- [ ] **Step 1: Write failing tests**
  - `ws-schemas`: `create` with `text: ''` rejected; `text` of 501 chars rejected; 500 accepted; an unknown field still rejected.
  - `ws-items` "create with text": a second participant receives `item_created` whose `item.text === 'hello'` and `item.version === 0`; the creator's messages up to `activity` contain no `editing`; `ctx`-level: a following `edit_save` from **another** member on the item is not refused `being_edited` (so no lease is held); `listActivity` has exactly one `created` row.
  - "create with text on a full board": seed to 300 live items, create with text → `refused board_full`; the item count is unchanged and `next_note_no` is unchanged.
  - "create with text on a locked board": lock the board (facilitator `lock`), an already-admitted member creates with text → `item_created`.
  - "create without text is unchanged": the creator gets `item_created` then `editing` with `by` = creator (pin the existing sequence).
- [ ] **Step 2: Run** `node --test tests/ws-items.test.js tests/ws-schemas.test.js`; expect the new tests to FAIL.
- [ ] **Step 3: Implement.** Schema field as in Global Constraints. `createItem` inserts `text` in the same INSERT. In `itemRoutes.create`, pass `msg.text`; when `msg.text !== undefined`, publish `item_created` and activity only (keep `announceCreated` for the leased path; add a small sibling or a flag, whichever stays under the thresholds).
- [ ] **Step 4: Run** the same tests and expect PASS; then `npm run verify`.
- [ ] **Step 5: Commit** `feat(ws): create may carry text, written in one commit with no lease`.

### Task 2: Client models: draft editor and column slots

**Files:**
- Modify: `public/js/model/editor.js`
- Create: `public/js/model/slot.js`
- Test: `tests/editor.test.js` (or a new `tests/editor-draft.test.js` if editor.test.js would pass 400 lines), `tests/slot.test.js`

**Interfaces:**
- Produces (editor.js):
  - `openDraft({ kind, geometry }) → editor` with `itemId: null`, `draft: ''`, `opened: ''`, `phase: 'open'`, `create: { kind, geometry }`, `ambiguous: false`.
  - `isDraft(editor) → boolean`.
  - `finish(editor, ref, now)` on a draft: trimmed-empty → `{ editor: null, send: [] }`; with text → `{ phase:'saving', pending:{ ref, draft } }` and `send: [{ type:'create', kind, ...geometry, text: draft, ref }]`. When `ambiguous` is true, `finish` returns unchanged (only `saveDraft` sends).
  - `saveDraft(editor, ref, now)`: the explicit Save button and Ctrl+Enter; same as `finish` but ignores `ambiguous` and clears it.
  - `cancelDraft(editor) → { editor: null, send: [] }`.
  - `editorEvent` on a draft: `item_created` whose `ref` equals `pending.ref` → `null`; `refused` with that ref → reopened with the notice from Global Constraints.
  - `editorDisconnected` on a draft: `phase:'offline'`; if `pending` was set, `ambiguous: true`.
  - `editorWelcomed(editor, item, ref)` on a draft: returns `{ editor: { ...phase:'open', pending:null, notice: ambiguous ? AMBIGUOUS_MESSAGE : null }, send: [] }`. It never sends and never looks up an item.
  - `editorTick` save timeout applies to a draft save.
  - `unsaved` true for a draft with non-empty draft text; `editorOpening` with a typed draft open refuses with `BUSY_MESSAGE`; a clean draft is replaced (no `edit_end` for a draft).
  - Export `AMBIGUOUS_MESSAGE`, `CREATE_FAILED_MESSAGE`.
- Produces (slot.js): `columnSlot(items: {x,y,w,h}[], columnIndex: 0..3) → {x,y,w,h}` implementing the grid in Global Constraints; `items` are live items.

- [ ] **Step 1: Write failing tests** for every bullet above, one test each. Slot: empty column 2 → `{x:813,y:72,w:180,h:130}`; with that slot occupied → `{x:1007,y:72,…}`; slots 0 and 1 occupied → `{x:813,y:218,…}`; a column whose grid is full → below its lowest item.
- [ ] **Step 2: Run** `node --test tests/editor*.test.js tests/slot.test.js`; expect FAIL.
- [ ] **Step 3: Implement.** Keep the existing note paths untouched; branch on `isDraft` at the top of each function, extracting helpers to stay under the thresholds.
- [ ] **Step 4: Run** the tests and expect PASS; `npm run verify`.
- [ ] **Step 5: Commit** `feat(editor): local draft state for new notes`.

### Task 3: Overlay and canvas: drafts replace create-then-edit

**Files:**
- Modify: `public/js/canvas/editor-overlay.js`, `public/js/canvas/board-canvas.js`, `public/js/canvas/tool.js` (no change to placement maths), `public/css/canvas.css`
- Test: `tests/e2e/board-editor.spec.js`, new `tests/e2e/board-draft.spec.js`; update any e2e that places with the Note tool and then expects a server item before typing (grep `note-tool` in `tests/e2e`).

**Interfaces:**
- Consumes: Task 2 exports; `columnSlot`; `revealRect(view, rect, size, boardHeight)` from `model/view.js`.
- Produces: `startDraft({ kind, geometry, returnFocus: HTMLElement })` exported from `board-canvas.js` (Task 4 calls it). It reveals the geometry, paints the draft rect, opens the overlay focused; it is a no-op returning `false` when `overlay.canCreate()` is false or the board is offline.
- `EditorOverlay.openDraft(spec, returnFocus)`; Save and Cancel buttons (`type=button`, visible only for a draft); the blur contract and focus return from the spec's "Focus and blur contract"; `locate()` for a draft returns its geometry.
- The draft rect: a Konva.Rect on `layers.ui`, author's colour, standard corner radius, not rotated, removed when the editor closes or the note arrives.
- `place(geometry)` (Note tool) now calls `startDraft({ kind: kindAt(geometry), geometry, returnFocus: noteToolButton })` instead of sending `create`. The `created`/`afterOwnCreate` path stays for the action-from-note flow.

- [ ] **Step 1: Write failing e2e** in `board-draft.spec.js`:
  - Note tool click on Start Doing, type "x", Ctrl+Enter → one item in `start` with text "x" (assert via `probe(page,'column','#N')` and a second ws client's view).
  - A second participant has no item while the draft is open, and has it after save.
  - Esc on an empty draft → no item on the server (second client), Deleted notes count unchanged.
  - Typed draft + Cancel by mouse, by Tab then Enter, and by touch tap (`hasTouch` context) → no item; focus is back on `#note-tool`.
  - Ambiguous reconnect: type, press Ctrl+Enter, block the socket before the reply (`page.route`/`context.setOffline(true)`), restore → the notice text from Global Constraints is visible; blur does not create a second item.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/board-draft.spec.js`; expect FAIL.
- [ ] **Step 3: Implement**, then fix the existing e2e that assumed create-then-edit.
- [ ] **Step 4: Run** the full `npx playwright test` and `npm run verify`; expect PASS (the two perf tests skip).
- [ ] **Step 5: Commit** `feat(board): new notes are local drafts until saved`.

### Task 4: Column header strip, per-column add, "Add to…" menu

**Files:**
- Create: `public/js/canvas/column-headers.js`
- Modify: `public/board.html` (strip container before `#board-stage` inside `#board-canvas`; "Add to…" menu next to `#note-tool`), `public/js/canvas/columns.js` (stop drawing title and focus glyph/hit; keep bodies, band, `setHeight`, `highlight`), `public/js/canvas/board-canvas.js`, `public/js/canvas/tool.js`, `public/css/canvas.css` or `board.css` (put new CSS where the strip's neighbours live; `board.css` is already over 700 lines, so prefer `canvas.css`)
- Test: `tests/e2e/board-layout.spec.js` or new `tests/e2e/board-columns.spec.js`; update `board-layout-focus.spec.js` and any test that clicks the canvas focus glyph.

**Interfaces:**
- Consumes: `startDraft`, `columnSlot`, `focusColumn`, `toScreen`, `scaleOf`, `stage.onViewChange`, `COLUMN_TITLES`.
- Produces: `wireColumnHeaders({ root, stage, onAdd(index, button), onExpand(index), canAdd() }) → { refresh() }`. Header i: `<div class="cv-colhead">` with `<h2>` title, `<button>` "+ Add note"/"+ Add action" (aria-label per Global Constraints), and the expand `<button>` (aria-label "Expand …"). Positioned with `left = toScreen(view,{x:i*400,y:0}).x`, `width = 400·scaleOf(view)`, on every view change. `refresh()` sets `disabled`/`title` with the same rules as the Note tool (`OFFLINE_TITLE`, `BLOCKED_TITLE`).
- The global `#note-tool` click arms the tool **and** opens the "Add to…" `role="menu"` (reuse `popupMenu` behaviour from `panels/menu.js` or its `moveFocus`); choosing column i calls the same handler as header i. Esc closes menu and disarms. The probe `columns()` returns the strip's titles.

- [ ] **Step 1: Write failing e2e**: each of the four header buttons, by accessible name, creates its draft in that column, saved item lands in the column and is within the viewport; keyboard only: focus `#note-tool`, Enter, ArrowDown to "Stop Doing", Enter, type, Ctrl+Enter → item in `stop`; "Expand Actions" focuses the column and its "Add action to Actions" is still visible and works; at zoom min and at 800×600, the draft textarea's rect does not intersect the strip's rect; headers follow a horizontal pan (header 0 left edge equals column 0 screen x within 1 px).
- [ ] **Step 2: Run**; expect FAIL.
- [ ] **Step 3: Implement.** Leave the `.cv-note` keyboard caveat: moving notes is still pointer-only.
- [ ] **Step 4: Run** full `npx playwright test` and `npm run verify`; expect PASS.
- [ ] **Step 5: Commit** `feat(board): column header strip with per-column add and keyboard placement`.

# Whiteboard Stage 3 — Canvas Client Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Stage 2 debug view with the Konva board: fit-width view with zoom, pan and Focus column, a note tool with a ghost, lifted drags and resizes with font scaling, the text editor overlay, "is writing…", interpolated remote drags, and Team and Activity panels with Restore, so a team can run a full note-taking retro without facilitator tools.

**Architecture:** Client code splits in two. `public/js/model/` holds pure modules (view maths, note style, render diff, gesture and editor state machines, interpolation), unit-tested in Node and counted by c8. `public/js/canvas/` holds the thin Konva and DOM layer that applies them, tested by Playwright through a read-only `window.retroBoard` probe. State stays in `board-state.js` (immutable reducer from Stage 2). Rendering is incremental: each event yields a new state, `changedIds(prev, next)` names the items whose node must update, and only those nodes are touched. Konva 10.12.0 is vendored as a UMD file and read from `window.Konva`. The server changes once (Task 1), so the client can list deleted items for Restore.

**Tech Stack:** as Stage 2 — Node 20, express 4, ws 8, better-sqlite3 12, zod 4; node:test + c8; Playwright 1.64.1. New: Konva **10.12.0** (MIT), vendored.

**Spec:** `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` · **Roadmap:** `docs/superpowers/plans/2026-12-03-whiteboard-roadmap.md` · Stage 1 and Stage 2 plans (their Global Constraints still apply) · carry-forwards in `HANDOVER.md`.

## Global Constraints

- Thresholds as Stages 1–2 (30-line functions, cyclomatic 10, cognitive 15, 4 parameters, 400-line files, <3% duplication, ≥80% coverage). Deviations by ADR in `docs/adr/`, never inline disables. Gate: `npm run verify`, plus `npm run test:e2e`.
- Geometry is `BOARD` in `public/js/board-state.js`, which must equal `GEOMETRY` in `lib/geometry.js` (Task 1 pins it). Client-only additions: column header band `HEADER_H = 56` (placement and drags clamp `y ≥ 56`); board drawn height `min(24000, max(1200, lowest item bottom + 300))`.
- View: `fit = max(viewportWidth / 1600, 12 / 18)`; scale = `fit × zoom`, zoom **0.5–3**, steps ×1.2. Standard note font **18** board units at 180×130, so standard text is ≥12 px at zoom 1. Focus column margin **120** board units either side. View animations 350 ms ease-out-cubic.
- Note font: `18 × min(w / 180, h / 130)`; text inset **10** units on every side; line height **1.25**; family `"Hanken Grotesk", system-ui, sans-serif` (already in `public/fonts/`), loaded before the first draw. Text that does not fit is clipped with an ellipsis on the canvas; the editor scrolls.
- Every geometry the client sends goes through `clampGeometry` (the server closes the socket on a schema miss). `drag` is sent at most every **50 ms** (20/s, under the server's 30/s).
- Edit lease renewed every **10 s** while an editor is open. A save with no reply in **10 s** returns the editor to editable with the draft kept.
- Resting notes use a solid offset shadow; only a held or lifted note gets a blurred shadow (spike: blurred shadows on 300 notes drop Firefox to 13 fps). Note fill is the author's colour (the palette in `lib/colours.js` is already pastel); hold rings and the "writing" label use `shade(colour, 0.35)`.
- Polish: pick-up scales to 1.05, tilts 2.5°, deepens the shadow (150 ms); drop settles with `BackEaseOut` (250 ms); hovered target column tints; delete shrink-fades (200 ms), restore pops in (200 ms, `BackEaseOut`). `prefers-reduced-motion: reduce` makes every one of these and the view animations instant, re-read on change.
- All user text reaches the canvas through `Konva.Text` and the DOM through `textContent`; never HTML.
- Esc inside the editor saves and closes it and never reaches the board's Esc (fit width).
- The debug view (`board-debug.js`, `debug-editor.js`, the `.dbg*` CSS and `board-items.spec.js`) is deleted in Task 2 and must not return.

## Review Focus

1. **The connection drops mid-drag or mid-edit** — the server releases the hold, so the note settles to persisted geometry; the editor keeps its draft, becomes editable, and on the next `welcome` asks for its lease again (`edit_start`); `being_edited` keeps the draft with the conflict message. (Tasks 4, 5.)
2. **Zoom, pan or a window resize while the editor is open** — the overlay follows the note and stays within 1 px of the painted text box. (Task 5.)
3. **Someone deletes the note I am editing** — the draft stays with "This note was deleted; copy your text" and Save is disabled. (Task 5.)
4. **Pointer released outside the canvas or the window, or a touch `pointercancel`** — the gesture ends with a `release` (cancel: at persisted geometry); no hold is left until its 10 s lease runs out. (Task 4.)
5. **A note placed or dragged against an edge or over the header band** — it lands inside the board, below the header; nothing the client sends fails the server schema. (Tasks 4, 6.)

---

### Task 1: Carry-forwards — geometry parity and deleted items on the wire

**Files:** Modify `lib/items.js`, `lib/ws/itemRoutes.js`, `lib/ws/hello.js`, `public/js/board-state.js`, `.c8rc.json`; Test `tests/geometry-parity.test.js` (new), `tests/items.test.js`, `tests/ws-items.test.js`, `tests/ws-welcome.test.js`, `tests/board-state.test.js`.

**Interfaces:**
- `purgeOldestDeleted(db, boardId, keep) -> string[]` — the purged ids (was a count; the `purged` activity row still logs `{ count: ids.length }`).
- `listDeletedItems(db, boardId) -> item[]` — soft-deleted items, ordered `deleted_at` DESC, then `id` ASC.
- `toClient(item)` gains `deletedAt` (ms, `null` when live).
- `item_deleted` becomes `{ type, itemId, item, rev, purged? }`: `item` is `toClient` of the deleted item (`deleted: true`), `purged` the ids removed in the same transaction (omitted when none).
- `welcome` gains `deleted: item[]` (`listDeletedItems`, `toClient`), read in the same synchronous call as `items`, filtered to what this session may restore: every deleted item for a facilitator, only the participant's own for anyone else. A late joiner who is not a facilitator therefore never receives another person's deleted text. `item_deleted` broadcasts the item to everyone: the item was live, so every connected member had already received its text.
- `board-state.js`: `state.deleted` (id → item). `initialState` fills it from `welcome.deleted`; `item_deleted` moves the item there and removes every `purged` id; `item_restored` removes it. New export `restorable(state) -> item[]` (the same order as `listDeletedItems`: `deletedAt` DESC, then `id` ASC) and `canChangeText(state, item) -> boolean` (author, or `me` is a facilitator in `state.team`).
- `.c8rc.json` `include` adds `public/js/board-state.js` and `public/js/model/**`.

- [ ] **Step 1:** Tests: `BOARD` matches `GEOMETRY` field by field, with `BOARD.width` ↔ `GEOMETRY.boardWidth` the only renamed key and no key unmapped on either side (`await import()` of the client module beside `require` of the server one); 502 deletes with `keep` 500 return the 2 oldest ids; welcome after a delete carries the item in `deleted` and not in `items`; a member's welcome omits another participant's deleted item and a facilitator's includes it; a note and an action deleted in the same millisecond, and items deleted in reverse creation order, list in that same order from both `listDeletedItems` and `restorable`; the 501st delete's `item_deleted` lists the purged id; reducer: delete moves the item to `deleted`, restore removes it, `purged` ids vanish from `deleted`; `restorable` orders newest first; `canChangeText` true for author and facilitator, false for others.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: deleted items on the wire; geometry parity test`.

### Task 2: Konva stage and view — fit, zoom, pan, Focus

**Files:** Add `public/vendor/konva-10.12.0/konva.min.js` and its `LICENSE` (from `npm pack konva@10.12.0`, unmodified); Create `public/js/model/view.js`, `public/js/canvas/stage.js`, `public/js/canvas/columns.js`, `public/js/canvas/board-canvas.js`, `public/css/canvas.css`; Modify `public/board.html`, `public/js/board-shell.js`, `public/css/board.css` (delete `.dbg*` rules); Move `public/js/debug-gesture.js` → `public/js/model/gesture.js` (editor functions → `public/js/model/editor.js`), keeping their tests green under new import paths; Delete `public/js/board-debug.js`, `public/js/debug-editor.js`, `tests/e2e/board-items.spec.js`; Test `tests/view.test.js`, `tests/e2e/board-canvas.spec.js`.

**Interfaces:**
- `model/view.js`: `HEADER_H = 56`, `ZOOM = { min: 0.5, max: 3, step: 1.2 }`; a view is `{ fit, zoom, x, y }` (x, y = scroll offset in screen px).
  - `fitScale(viewportWidth) -> number`; `scaleOf(view) -> number`.
  - `clampView(view, viewport, boardHeight) -> view` — `viewport = { width, height }`; x, y within `[0, content − viewport]`.
  - `zoomAbout(view, zoom, point, viewport, boardHeight) -> view` — clamps zoom; the board point under `point` stays under it.
  - `focusColumn(view, index, viewport, boardHeight) -> view` — the column plus 120 units each side fills the width; the board `y` at the viewport top is kept.
  - `fitWidth(view, viewport, boardHeight) -> view` — zoom 1, x 0, board `y` at the top kept.
  - `toBoard(view, point) -> { x, y }`, `toScreen(view, point) -> { x, y }`.
  - `boardHeight(items) -> number` (rule in Global Constraints).
  - `clampToBoard(geometry) -> geometry` — `clampGeometry` with `y ≥ HEADER_H`.
  - `easeOutCubic(k) -> number`.
- `canvas/stage.js`: `createStage(container) -> { stage, layers: { bg, notes, lift, ui }, getView(), setView(view, { animate }), boardPoint(event) -> {x, y}, onViewChange(fn) }`. Handles wheel (scroll), Shift+wheel (pan x), Ctrl+wheel (zoom at cursor), drag on empty board to pan (grab / grabbing cursor), Ctrl + / Ctrl − / Ctrl 0 (`preventDefault`, so the browser's page zoom is not used), Esc → fit width unless focus is in a text field, `ResizeObserver` → refit.
- `canvas/columns.js`: `drawColumns(layer, { onFocus }) -> { setHeight(h), highlight(index | null) }` — four columns titled Keep Doing / Stop Doing / Start Doing / Actions, each header with a ⤢ hit area calling `onFocus(index)`.
- `canvas/board-canvas.js`: `startBoard(welcome, ws)` (Task 5 changes the second argument to a `link`; every welcome; a reconnect replaces state, keeps the stage), `boardMessage(msg)`, `boardDisconnected()`. Sets `window.retroBoard = { view() -> { scale, zoom, x, y } }` (extended in later tasks). The probe is read-only and returns only rendered results (positions, sizes, visible labels, holder colour owner, overlay alignment), never internal render bookkeeping, because e2e tests cannot find canvas content through the DOM.
- `board.html`: `<script src="/vendor/konva-10.12.0/konva.min.js">` before the shell module; the board section becomes `#board-canvas` with a tool row: Note tool button (`aria-pressed`), zoom out, `input[type=range]` 50–300 % labelled "Zoom", zoom in, Fit. A visible line under the board: "The board is drawn on a canvas, so it can't yet be used with a keyboard or screen reader." (decided by David, spec § Accessibility).
- `board-shell.js`: calls `startBoard` / `boardMessage` instead of the debug view, and `boardDisconnected()` in `onClose`.

- [ ] **Step 1:** Unit tests: `fitScale(1600) === 1`, `fitScale(800) === 12/18` (floor), `fitScale(3200) === 2`; `zoomAbout` keeps the board point under the cursor (round trip `toBoard` before/after within 1e-9) and clamps zoom to 0.5 and 3; `clampView` never yields negative offsets or offsets past the content; `focusColumn(…, 2, …)` puts board x `800 − 120` at screen 0 and `1200 + 120` at the viewport's right edge; `boardHeight([])` 1200, with an item bottom at 2000 → 2300, at 23900 → 24000; `clampToBoard({ x: -5, y: 10, w: 180, h: 130 })` → `{ x: 0, y: 56, … }`. E2E: the board shows four column titles; Ctrl+= raises `retroBoard.view().zoom` and Ctrl+0 returns it to 1; the slider at 200 % gives zoom 2; Esc returns to fit; at a 1366×768 viewport, `scale × 18 ≥ 12`.
- [ ] **Step 2–4:** FAIL → implement → PASS (`npm test`, `npm run test:e2e`).
- [ ] **Step 5:** Commit `feat: Konva stage with fit, zoom, pan and Focus column`.

### Task 3: Note nodes and incremental render

**Files:** Create `public/js/model/style.js`, `public/js/model/diff.js`, `public/js/model/motion.js`, `public/js/canvas/notes.js`, `tests/e2e/helpers/wsClient.js`; Modify `public/js/canvas/board-canvas.js`; Test `tests/style.test.js`, `tests/diff.test.js`, `tests/e2e/board-canvas.spec.js`.

**Interfaces:**
- `model/style.js`: `fontFor({ w, h }) -> number`; `textBox({ x, y, w, h }) -> { x, y, width, height }` (10-unit inset; Konva text and the editor overlay both use it); `shade(hex, amount) -> hex` (mix toward black); `refOf(item) -> '#n' | 'An'`; `labelFor(state, item) -> { text, writing: boolean }` — saved text, or "Name is writing…" when another participant holds the edit lease on an empty item.
- `model/diff.js`: `changedIds(prev, next) -> { added: id[], changed: id[], removed: id[] }` — an id is changed when its `items`, `holds`, `edits` or `drags` entry differs by reference; a different `team` reference marks every live id changed.
- `model/motion.js`: `reducedMotion() -> boolean` (live `matchMedia`, injectable for tests); `duration(seconds) -> seconds` (0.001 when reduced).
- `canvas/notes.js`: `class NoteLayer { constructor(layers, { person }); sync(state, ids); node(id) -> Konva.Group | null; remove(id, { animate }); add(id, { animate }) }`. A note group: rect (fill = author colour, solid offset shadow), ref label bottom-left, body text at `textBox`, hold ring in `shade(holder colour)` when held by someone else.
- `board-canvas.js` keeps `prev` and `state`; after each `applyEvent` it calls `notes.sync(state, changedIds(prev, state))`, grows the columns to `boardHeight`, and runs the delete / restore animations. `window.retroBoard` gains `rect(ref) -> { x, y, width, height }` (client px) and `label(ref) -> string`.
- `tests/e2e/helpers/wsClient.js` (e2e fixture until the Note tool exists, and for Tasks 4–8): `joinByLink(link, name) -> client` — a Node `ws` participant that runs the real hello flow against the test server; `client.create(geometry) -> item` (waits for its `item_created`, so it holds the edit lease), `client.save(itemId, version, text)` and `client.endEdit(itemId)` (either frees the edit lease; a seeded note a browser will edit must go through one first), `client.hold(itemId)`, `client.drag(itemId, geometry)`, `client.release(itemId, geometry)`, `client.close()`. Browser pages assert what they render through `window.retroBoard`.

- [ ] **Step 1:** Unit tests: `fontFor({ w: 180, h: 130 }) === 18`, `fontFor({ w: 360, h: 130 }) === 18` (min of ratios), `fontFor({ w: 360, h: 260 }) === 36`; `textBox` insets 10; `shade('#ffffff', 0.35)` → `#a6a6a6`; `labelFor` shows "Ann is writing…" for another's lease on an empty note, the saved text once present, and the empty string for my own lease; `changedIds`: a `dragging` event marks only its id; `held` marks only its id; an unchanged state yields three empty lists; a `team` change marks all; `duration` returns 0.001 under reduced motion. E2E (browser A plus a `wsClient` participant "Cat"): Cat creates a note and A sees it with "Cat is writing…"; after `client.save` A sees the text; (Incremental rendering is pinned by the `changedIds` unit tests and the Task 8 perf spec; the probe stays rendered-only.)
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: note nodes with incremental render and delete/restore motion`.

### Task 4: Move, resize and remote drags

**Files:** Modify `public/js/model/gesture.js`; Create `public/js/model/interp.js`, `public/js/canvas/interaction.js`; Modify `public/js/canvas/board-canvas.js`, `public/js/canvas/notes.js`; Test `tests/gesture.test.js` (the moved Stage 2 gesture tests plus new ones), `tests/interp.test.js`, `tests/e2e/board-canvas.spec.js`.

**Interfaces:**
- `model/gesture.js`: a gesture is `{ itemId, ref, kind: 'move' | 'resize', phase, preview, sentAt }`; phases `pending → active → releasing`, plus `abandoned` (Stage 2 semantics kept).
  - `startGesture(item, ref, kind) -> { gesture, send: [hold] }`.
  - `updateGesture(gesture, geometry, now) -> { gesture, send }` — preview = `clampToBoard(geometry)`; while `pending` the preview moves locally and nothing is sent (optimistic lift); while `active` a `drag` is sent when ≥50 ms since the last.
  - `heartbeat(gesture, now) -> { gesture, send }` — while `active`, if no `drag` was sent for **3000 ms**, re-send a `drag` with the current preview (or persisted geometry), so a pointer held still keeps the 10 s hold. `interaction.js` calls it from a 1 s interval while a gesture is active.
  - `endGesture(gesture, item, cancelled) -> { gesture, send }` — as Stage 2; cancelled releases at persisted geometry.
  - `gestureEvent(gesture, msg, item) -> { gesture, send, settle: boolean }` — on our `held` while `pending`, send one `drag` with the current preview at once; `settle: true` whenever the gesture ends without our `item_moved` (refusal, `released` for our hold before pointer-up, `item_deleted`), telling the canvas to animate the note back to persisted geometry.
  - `gestureDisconnected(gesture) -> { gesture: null, settle: true }`.
- `model/interp.js`: `approach(current, target, dtMs, tauMs = 60) -> geometry` — exponential smoothing per field, snapping to target within 0.5 units.
- `canvas/interaction.js`: `wireInteraction({ stage, notes, send, getState, newRef }) -> { onEvent(msg), disconnected() }`. Move = Konva drag on the note group (lift to the `lift` layer, pick-up animation, the painted note trailing the pointer through `approach` with `tauMs` 30, column highlight via `columns.highlight`, `dragBoundFunc` applying `clampToBoard`); resize = a `Konva.Transformer` on the selected note (corner and edge anchors, no rotation), each transform step feeding `updateGesture` with `kind: 'resize'` and re-laying the text at `fontFor` live; pointer-up anywhere in the window and `pointercancel` end the gesture. A note held by someone else is not draggable (cursor `not-allowed`).
- Remote drags: a `Konva.Animation` on the notes layer runs only while `state.drags` is non-empty, moving each dragged node by `approach` toward its `drags` target; on `item_moved` the node tweens to persisted geometry (settle).
- `window.retroBoard` gains `holder(ref) -> participantId | null`.

- [ ] **Step 1:** Unit tests (keep every Stage 2 gesture test, adapted to `updateGesture`): a pending gesture's preview follows updates with `send: []`; `heartbeat` at +2999 ms sends nothing and at +3000 ms sends one `drag`; a late `held` after pointer-up (`abandoned`) sends `release` at persisted geometry and no `drag`; on `held` it sends exactly one `drag` carrying the latest preview; two updates 20 ms apart while active send one `drag`; `updateGesture` with `x: -50, y: 5` previews `x: 0, y: 56` (Review Focus 5); a refused `held` returns `settle: true`; `released` for our hold before pointer-up returns `settle: true`; `pointercancel` (`cancelled: true`) sends `release` with persisted geometry (Review Focus 4); `gestureDisconnected` settles; a resize preview of `w: 60` clamps to 90; `approach` covers ~63 % of the gap after one `tau`, and snaps within 0.5. E2E (browser A plus browser B; notes seeded by a `wsClient`): A drags `#1` from Keep into Stop and B's `rect('#1')` ends in the Stop column; during A's drag B's `holder('#1')` is A; A resizes `#1` from a corner to about twice its width and height and B sees both doubled (`rect` ratios ≈ 2 ± 0.05) and the font doubled; a width-only resize leaves the font unchanged; a note held still for 12 s mid-drag is still held (`holder('#1')` is A); mouse released outside the page ends the drag and the hold (B's `holder('#1')` becomes null without waiting 10 s).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: lifted drag, live resize and interpolated remote drags`.

### Task 5: Editor overlay

**Files:** Modify `public/js/model/editor.js`, `public/js/board-shell.js`; Create `public/js/canvas/editor-overlay.js`, `public/js/model/link.js`; Modify `public/js/canvas/board-canvas.js`, `public/css/canvas.css`; Test `tests/editor.test.js` (the moved Stage 2 editor tests plus new ones), `tests/link.test.js`, `tests/e2e/board-editor.spec.js`.

**Interfaces:**
- `model/editor.js`: an editor is `{ itemId, version, opened, draft, phase: 'open' | 'saving' | 'offline', leaseRef, pending, notice, savingSince, gone }`; `leaseRef` is the ref of the latest `edit_start` (or the create ref for a fresh note), `pending` is `{ ref, draft }` for the one unanswered `edit_save`, else `null`. **At most one save is ever in flight:** a save with no reply in 10 s means the link is broken, so the client drops the socket and reconciles from the next `welcome`. Dropping **detaches synchronously** (see `model/link.js` below), so nothing the old socket delivers afterwards reaches the editor. Copy (exact):
  `STALE_MESSAGE = 'This note changed; copy your text'` · `HELD_MESSAGE = 'Someone else is editing this note; copy your text'` · `DELETED_MESSAGE = 'This note was deleted; copy your text'` · `OFFLINE_MESSAGE = 'Reconnecting… your text is kept.'` · `BUSY_MESSAGE` (Stage 2).
  - `openEditor(item, ref)`, `editorOpening(editor, item, ref)` (Stage 2 rules: a dirty draft is never replaced).
  - `typed(editor, text) -> editor` — ignored while `saving` (read-only); allowed while `offline`.
  - `isDirty(editor) -> boolean` (`draft !== opened`).
  - `finish(editor, ref, now) -> { editor, send }` — blur, Ctrl+Enter or Esc: `offline` or `gone` → nothing sent, editor kept; clean → `edit_end`, editor null; dirty → `edit_save` with `editor.version`, phase `saving`, `pending = { ref, draft }`, `savingSince = now`.
  - `editorEvent(editor, msg) -> { editor, send }` — considers messages whose `ref` equals `pending.ref` or `leaseRef`, plus `item_deleted` for our item: `item_edited` (pending ref) → close (null); `refused` (either ref) `stale` / `being_edited` / `gone` → `open` with `STALE_MESSAGE` / `HELD_MESSAGE` / `DELETED_MESSAGE` (`gone: true`), `pending = null`, draft kept; any other refusal → `open` with `Refused: <code>`; `item_deleted` → `open`, `gone: true`, `DELETED_MESSAGE`. Every `edit_start` the editor sends sets `leaseRef` to its ref.
  - `editorTick(editor, now) -> { editor, dropSocket: boolean }` — `saving` for ≥10 000 ms → phase `offline` with `OFFLINE_MESSAGE`, draft kept and editable, `dropSocket: true` (the canvas calls `link.drop()`).
  - `editorDisconnected(editor) -> editor` — phase `offline`, `OFFLINE_MESSAGE`, draft and `pending` kept.
  - `editorWelcomed(editor, item, ref) -> { editor, send }` (`item` from the new state, or `undefined`) — no item → `gone: true`, `DELETED_MESSAGE`. Otherwise `pending` is resolved first: if `item.text === pending.draft` the save landed, so `version` and `opened` are adopted from `item`. Then: draft equals `item.text` → close (null, nothing sent: a new socket holds no lease); `item.version` equals the editor's (after adoption) → phase `open`, send `edit_start`; else → keep the draft with `STALE_MESSAGE`, send `edit_start`. `pending` becomes `null`. A `being_edited` refusal of that `edit_start` shows `HELD_MESSAGE`.
- `model/link.js` (pure, injectable socket factory): `createLink({ open, onMessage, onClose }) -> { connect(), send(msg), drop() }`. `connect()` opens a socket and makes it current; messages and close events from any socket that is not current are ignored; `drop()` synchronously clears the current socket (so its later messages are ignored at once), closes it, and calls `onClose` itself so reconnection is scheduled as for any close. `board-shell.js` moves its socket bookkeeping onto it, and `startBoard(welcome, link)` receives the link instead of a raw `ws`.
- `model/view.js` gains `overlayBox(view, geometry) -> { left, top, width, height, fontSize }` in container px, from `textBox` and `fontFor` × scale.
- `canvas/editor-overlay.js`: `class EditorOverlay { constructor(container, { send, newRef }); open(item, ref, { ask }); onEvent(msg); onView(view); disconnected(); welcomed(state); isDirty() }` — a `textarea` (`maxLength` 500, `aria-label` "Note text", same font, line height 1.25, zero padding, transparent background) placed with `overlayBox`; the Konva body text hides while it is open and reappears with the saved text with no reflow; `readOnly` while `saving`; a notice line under it (`role="status"`); renew every 10 s (not while `offline`); 1 s tick for `editorTick`. Keys go through pure `editorKey(event) -> 'finish' | null` in `model/editor.js`: Ctrl+Enter and Esc finish (Esc `stopPropagation`); both return `null` while `event.isComposing` or `keyCode === 229` (IME). Double-click / double-tap a note opens it when `canChangeText`. `window.retroBoard` gains `overlayDelta() -> { dx, dy, dw, dh } | null` (spike method).

- [ ] **Step 1:** Unit tests: acceptance (b) — after `finish` on a dirty draft, `typed` changes nothing until the reply, and our `item_edited` closes the editor; `stale` and `being_edited` return an editable editor with the draft intact and the matching message; `editorTick` at +9 999 ms keeps `saving`, at +10 000 ms returns `offline` with the draft editable and `dropSocket: true`; `editorDisconnected` during `saving` keeps the draft and `pending`; `finish` while `offline` sends nothing and keeps the editor; lost-ack reconciliation through `editorWelcomed` — (i) save landed, nothing typed since → closes, sends nothing; (ii) save landed, user typed more while offline → adopts the saved version, keeps the newer draft, sends `edit_start`, and a following `finish` saves with the adopted version; (iii) save landed, user reverted the text to the original while offline → editor stays open and dirty against the saved text (no silent overwrite either way); (iv) save never arrived → same version, sends `edit_start`, draft kept; (v) someone else saved meanwhile → `STALE_MESSAGE`; (vi) item gone → `DELETED_MESSAGE` (Review Focus 1, 3); `editorEvent` ignores an `item_edited` whose ref is not `pending.ref`; `finish` on a clean draft sends `edit_end`; integration (Node, `wsHarness`, the real server routes): save, drop the socket before reading the reply, rejoin, and `editorWelcomed` on the new welcome yields case (i); `link` with a fake socket: after `drop()`, a save acknowledgement the old socket then emits (after the user typed more, before any replacement socket exists) never reaches `onMessage`, the draft is untouched, and `onClose` has fired once; a message from a superseded socket after `connect()` is ignored; duplicate tabs of one participant, both on first open and on the `edit_start` after a reconnect: tab B's `edit_start` (matched by `leaseRef`) on a note tab A is editing is refused `being_edited` and B shows `HELD_MESSAGE` with its draft (leases belong to sockets; `state.edits` names only the participant, so B never treats A's lease as its own); `item_deleted` keeps the draft with `DELETED_MESSAGE` and later `finish` sends nothing; `overlayBox` at scale 2 doubles every field; `editorKey` returns `null` for Enter, Ctrl+Enter and Esc with `isComposing: true` or `keyCode: 229`. IME e2e (Chromium, a CDP session: `Input.imeSetComposition` steps then `Input.insertText`): the Japanese phrase `今日はいい天気` composed into A's editor, with Enter and Esc pressed mid-composition, leaves the editor open; after Ctrl+Enter B shows the phrase intact. E2E (A is the board's creator, so a facilitator, and edits notes seeded by a `wsClient`): overlay `overlayDelta()` every field ≤1 px at zoom 0.5, 1 and 2, and after Ctrl+= while open (Review Focus 2); typing then Ctrl+Enter shows the text to B; the textarea is `readOnly` immediately after Ctrl+Enter, before the reply; Esc while editing closes the editor and leaves the zoom unchanged.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: editor overlay with read-only save and draft recovery`.

### Task 6: Note tool and the create flow

**Files:** Create `public/js/canvas/tool.js`; Modify `public/js/model/editor.js`, `public/js/canvas/board-canvas.js`; Test `tests/editor.test.js`, `tests/e2e/board-canvas.spec.js`.

**Interfaces:**
- `model/editor.js`: `canCreate(editor) -> boolean` (no editor, or a clean one); `afterOwnCreate(editor, item, ref) -> { editor, send, openNew: boolean }` — clean or no editor → `openNew: true`, nothing sent (the server already gave this socket the lease on the new item); dirty → `openNew: false`, send `edit_end` for the new item and `edit_start` for the draft's item with `ref`, keeping the draft (acceptance (a)).
- `canvas/tool.js`: `wireNoteTool({ stage, button, columns, canCreate, onPlace }) -> { disarm() }` — the Note button toggles a ghost (author colour, 0.85 opacity, 3° tilt, blurred shadow) that follows the pointer, highlighting the column under its centre; click or tap places it: `onPlace(clampToBoard({ x − 90, y − 65, w: 180, h: 130 }))`; Esc or the button again disarms. The button is `disabled` while `canCreate` is false, with title "Finish your current note first".
- `board-canvas.js`: `onPlace(geometry)` sends `create { kind: 'note', ref, x, y, w, h }` with the clamped geometry and records the ref; on our `item_created` it runs `afterOwnCreate`, then (when `openNew`) pops the note in and opens the editor with `{ ask: false }`.

- [ ] **Step 1:** Unit tests: `canCreate` false for a dirty draft, true for clean or none; acceptance (a): with a create in flight and the draft dirtied, `afterOwnCreate` sends `[edit_end(new), edit_start(draft item)]` and keeps the draft; a following `being_edited` refusal keeps the draft with `HELD_MESSAGE`; with a clean editor it returns `openNew: true` and sends nothing. Unit test: the message `onPlace` builds for a click at the board's top-left corner passes `sessionMessageSchema` (imported in the Node test). E2E: Note tool → click in Start Doing → the editor opens on a new `#1` in the `start` column; a click at the very top of the board places the note with `y ≥ 56` and the socket stays open (Review Focus 5); with a dirty draft the Note button is disabled.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: note tool with ghost placement and guarded create`.

### Task 7: Delete, Activity and Team panels

**Files:** Create `public/js/panels/activity.js`, `public/js/canvas/note-menu.js`; Modify `public/board.html`, `public/js/board-view.js`, `public/js/canvas/board-canvas.js`, `public/css/canvas.css`; Test `tests/activity-view.test.js` (pure parts), `tests/e2e/board-activity.spec.js`.

**Interfaces:**
- `panels/activity.js`: `describe(entry) -> string` (pure; e.g. "Ann added #3", "Ben moved #3 to Stop Doing", "Ann deleted #3", "Ann restored #3", "Ann joined", "12 deleted notes removed permanently"); `renderActivity(root, state, { onRestore })` renders the newest 100 entries newest first in a collapsible panel under Team (`<details open>`, summary "Activity"), each with the actor's colour dot and time; a `deleted` entry shows **Restore** only when its item is in `state.deleted` and `canChangeText`. Under it a "Deleted notes (n)" list from `restorable(state)` filtered by `canChangeText`, each `#n "first 40 chars…"` with Restore — this list, not activity rows, is the source of truth. Re-rendered only on `activity`, `item_deleted`, `item_restored`, `team` and `welcome`.
- `canvas/note-menu.js`: a small HTML menu floating above the selected note (follows view changes) with **Edit** and **Delete** for `canChangeText`, nothing otherwise; Delete / Backspace on a selected note (focus not in a text field) deletes it. A `refused` `gone` on restore drops the item from `state.deleted` and toasts "That note was removed permanently".
- `board-view.js` `renderTeam`: unchanged rendering; online members sorted first.

- [ ] **Step 1:** Unit tests: `describe` for each `ACTIVITY_KINDS` entry with the column names Keep Doing / Stop Doing / Start Doing / Actions; Restore shown for my deleted note, hidden for another's when I am not a facilitator, shown for any when I am; a deleted item with no activity row still appears in the Deleted list. E2E (two contexts, A creator/facilitator, B member): B cannot see Delete on A's note; A deletes `#1`, it shrink-fades for B and B's Activity shows "Ann deleted #1"; A restores from the Deleted list and B sees `#1` again with its text.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: delete, restore list and activity panel`.

### Task 8: Acceptance gate and stage close

**Files:** Create `tests/e2e/helpers/seed.js`, `tests/e2e/board-perf.spec.js`; Modify `playwright.config.js`, `HANDOVER.md`.

**Interfaces:**
- `seed.js`: `seedBoard(teamLink, { notes, draggers }) -> { stop() }` — Node `ws` clients joining as "Seed 1…n" (one socket each), creating `notes` items paced at 50 messages/s, then each of `draggers` participants holds one note and drags it at 15 Hz.
- `board-perf.spec.js` runs only with `PERF=1`: 300 notes, 10 draggers, the page counts `requestAnimationFrame` for 3 s while the user drags a note; asserts ≥55 fps at 1366×768 and 1920×1080.
- `playwright.config.js`: with `PERF=1` adds a `firefox` project for the perf spec; with `PW_WEBKIT=1` adds a `webkit` project (Safari's engine) running `board-canvas.spec.js`, `board-editor.spec.js` and the perf spec.

- [ ] **Step 1:** `npm run verify` and `npm run test:e2e` green; `PERF=1 npx playwright test board-perf` passes in Chromium and Firefox at both sizes; `PW_WEBKIT=1 npx playwright test --project=webkit` passes. It stands in for real Safari (see Step 2), so it is required, not optional.
- [ ] **Step 2:** **Manual gate for David** (spec acceptance, outstanding from the spike) — record each result in the PR description as a table of browser + version, device/hardware, viewport, fps and pass/fail, covering Chrome, Edge and Firefox at 1366×768 and 1920×1080 with 300 notes and 10 seeded draggers (`seedBoard`), and: iPad Safari: tap Note then tap to place, finger drag, finger resize, drag empty board to pan, double-tap to edit; emoji via Win + . ; reduced motion on: no animation runs. Any failure becomes a fix task on this branch before merge. A row not run blocks the merge unless David waives it in writing in the PR. **Waived by David (2026-12-04):** real Safari on macOS and manual Japanese IME typing, as he has no Mac; they are covered instead by the required WebKit project (Step 1) and the CDP IME test (Task 5).
- [ ] **Step 3:** TagTeam stage-review debate "Code review and security audit: Stage 3" over the stage's commit range, in parallel with the final whole-branch reviewer; every named defect fixed or rebutted, in one fix wave.
- [ ] **Step 4:** Update `HANDOVER.md` (prune the Stage 3 carry-forwards, keep Stages 4–5, add anything deferred), push, open the PR.

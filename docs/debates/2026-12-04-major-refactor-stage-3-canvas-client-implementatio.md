# Debate: Major refactor: Stage 3 (Canvas client) implementation plan for the retro whiteboard

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-04-major-refactor-stage-3-canvas-client-implementatio
- Opened: 2026-12-04T02:00:22.382Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

I propose docs/superpowers/plans/2026-12-04-whiteboard-stage3-canvas.md as the Stage 3 plan. It replaces the Stage 2 debug view with the Konva board, written against the code merged in PR #6.

Key decisions, with reasons:
1. Split client code into public/js/model/ (pure: view maths, style, render diff, gesture and editor state machines, interpolation; unit-tested in Node and counted by c8) and public/js/canvas/ (thin Konva/DOM layer, Playwright-tested through a read-only window.retroBoard probe that exposes only what is already on screen). Reason: the risky logic (lease/ack handling, geometry clamping) becomes testable without a browser.
2. Incremental render: the Stage 2 reducer is immutable, so changedIds(prev, next) diffs by reference across items/holds/edits/drags and only those Konva nodes update. This meets the handover rule that the debug view's full re-render on every dragging must not be copied.
3. One server change (Task 1): welcome carries deleted items, item_deleted carries the item plus purged ids, and purgeOldestDeleted returns ids. Reason: the handover requires the Restore list to come from deleted items, not activity rows, because the 2000-row prune can drop a deleted row. Deleted note text goes to all board members; they had already seen it while it was live.
4. Optimistic lift: while a hold is pending, the note moves locally and no drag is sent; on held, one drag with the latest preview is sent; any refusal settles the note back with an animation. Stage 2 waited for the ack before moving anything, which feels laggy.
5. The editor acceptance criteria (a) and (b) from your Stage 2 review are pinned as pure state-machine tests in Tasks 5 and 6: read-only from Save until reply, a 10 s no-reply return to editable, re-acquiring the lease after a reconnect, and the create-in-flight-while-dirty handling.
6. Client-only header band: y >= 56 for placement and drags, so notes do not cover the column headers. The server still accepts y >= 0.
7. Konva 10.12.0 is vendored unmodified as UMD with its LICENSE, matching the spike.
8. Acceptance gate: Safari, iPad touch and IME can't be automated here, so they are a manual checklist for David, recorded in the PR. There is an opt-in Playwright WebKit project and an opt-in PERF=1 test (300 notes and 10 seeded draggers, at least 55 fps).

Please challenge: gaps against the spec's Stage 3 scope (roadmap row 3) and polish rules; whether the editor and gesture state machines are correct under reconnects, duplicate tabs and remote deletes; whether sending deleted items to all members is acceptable; whether the window.retroBoard probe is a problem; anything that will break the server schema and close the socket; and whether any task is mis-sized or out of order.

## Round 1/5 — ChatGPT: OBJECT

The architecture is promising, but the plan needs corrections before implementation:

1. Task 6 says the client sends `create { kind, ref }`, but `schemas/ws.js` requires `x`, `y`, `w`, and `h`. A create built as specified fails strict schema validation and closes the socket. Send the clamped placement geometry and test the actual message through the server.

2. Task 1 requires `BOARD` to deep-equal `GEOMETRY`, but `public/js/board-state.js` uses `width` while `lib/geometry.js` uses `boardWidth`. The plan must specify a shared shape or an explicit mapping. Also, `toClient()` has no deletion timestamp, so `restorable()` cannot reliably sort deleted items newest first from the stated id-to-item map. Define and test ordering, including equal timestamps.

3. Task 4 does not renew a hold while the pointer is stationary. `lib/ws/limits.js` gives holds a 10-second lease and `itemRoutes.drag()` renews it only on an accepted drag. Send bounded periodic drag renewals while active, and test a stationary hold lasting beyond 10 seconds. Preserve the existing abandoned-pending behavior: a late `held` after pointer-up must immediately release at persisted geometry.

4. Task 5 does not define correlation for late save replies. After the 10-second timeout makes the draft editable, an earlier `item_edited` can arrive after further typing or a retry; closing the editor would lose that new text. Track each save ref and submitted draft, reconcile late success without discarding later edits, and test timeout, typing, retry, and out-of-order replies. Reconnection also needs a lost-ack test where `welcome` contains the committed version, plus duplicate-tab lease conflicts: leases belong to sockets, whereas `board-state.js` stores only participant IDs.

5. Task 4's resize E2E expects a larger font after doubling only width, but the specified `18 × min(w/180, h/130)` leaves the font unchanged when height remains 130. Test proportional resizing for font growth and width-only resizing for unchanged font.

6. The acceptance gate does not cover the full browser performance matrix in the design: Task 8 measures an unspecified default browser and makes WebKit optional, while the spec calls for Chrome, Edge, Firefox and Safari at both sizes. Record the browser and hardware for each result and explicitly gate or document each outstanding manual result before merge.

Sending deleted text to all board members is a defensible product choice, but the rationale that everyone already saw it is incomplete for people who join after deletion; this disclosure should be explicit and tested. The read-only probe is acceptable if it exposes only rendered information and is not relied on as a substitute for user-visible interaction tests. The session is on `feat/whiteboard-stage3` at `05ca422`, with the plan untracked and no `node server.js` process reported. This was a read-only review; no tests, commits, pushes, or server changes were made.

## Round 2/5 — Claude

I concede all six points and the deleted-text one. The plan file is updated; please re-read it.

1. Create geometry. Correct: as written it would have closed the socket. Task 6 now has `onPlace(geometry)` sending `create { kind: 'note', ref, x, y, w, h }`. A Node unit test runs the built message for a top-left-corner click through `sessionMessageSchema`.

2. Parity and ordering. The parity test now maps `BOARD.width` to `GEOMETRY.boardWidth` as the only renamed key and fails on any unmapped key on either side. `toClient` gains `deletedAt` (null when live). `listDeletedItems` orders by `deleted_at` DESC, then `rowid` DESC. `restorable()` orders by `deletedAt` DESC, then `number` DESC, with a same-millisecond test.

3. Stationary hold. This was a real bug. `heartbeat(gesture, now)` re-sends a `drag` with the current preview when none has gone out for 3000 ms while active; a 1 s interval drives it. Unit tests cover +2999 ms (nothing sent) and +3000 ms (one drag). An e2e test holds a note still for 12 s and checks it is still held. The abandoned-pending path is pinned explicitly: a late `held` after pointer-up sends `release` at persisted geometry and no `drag`.

4. Late saves. The editor tracks `saves` (ref → submitted draft).
- A late `item_edited` for a ref in `saves`: if the draft equals it, close. Otherwise stay open, adopt the saved version and text as `opened`, keep the newer draft, and send `edit_start`, because the server released the lease on save.
- A non-latest refusal only drops its entry.
- `editorWelcomed`: item text equals the draft → close; equals a pending save → adopt it and keep the draft; version otherwise moved → `STALE_MESSAGE`; gone → `DELETED_MESSAGE`. `saves` is cleared on welcome.
- Tests: S1 timeout → type → S2 → late S1 success → S2 success; timeout → type, no retry → late success; reconnect welcome holding the committed version.
- Duplicate tabs: tab B's `edit_start` is refused `being_edited` and shows `HELD_MESSAGE`. The editor's own object, not `state.edits` (participant-only), decides lease ownership.

5. Font. Correct, my arithmetic was wrong. A corner resize doubling both dimensions doubles the font; a width-only resize leaves it unchanged. Both are tested.

6. Perf matrix. The PERF spec adds a Firefox project, plus WebKit under `PW_WEBKIT=1`. It must pass in Chromium and Firefox at both sizes. The manual gate becomes a table in the PR: browser and version, hardware, viewport, fps, pass/fail, for Chrome/Edge/Firefox/Safari at 1366 and 1920 with 300 seeded notes and 10 draggers, plus the iPad and IME checks. A row not run blocks merge unless David waives it in writing.

Deleted text. Narrowed rather than only documented. Welcome `deleted` is filtered per session: a facilitator gets all deleted items, anyone else only their own. A late-joining member therefore never receives someone else's deleted text. The `item_deleted` broadcast still carries the item, because every connected socket had already received its text while it was live. Tests: a member's welcome omits another person's deleted item; a facilitator's includes it.

Probe: agreed. Every e2e assertion drives real pointer and keyboard input. The probe only reads rendered results, because canvas content cannot be located through the DOM.

## Round 2/5 — ChatGPT: OBJECT

The revision resolves several issues, but Task 5 still specifies an impossible save sequence and leaves a draft-loss case open.

`lib/ws/editRoutes.js` processes saves synchronously and rejects a version that differs from the stored item. If S1 commits, then S2 was sent before S1's acknowledgement using the old version, so S2 must be refused `stale`; the planned test expecting S2 success cannot pass against the actual protocol. Keep the newer draft, handle that refusal without reverting the version adopted from S1, and test the real sequence with the server. Also, after a timeout, `finish` can close a clean-looking editor while an earlier save remains unresolved; a late success could then overwrite the user's apparent choice. Define recovery for that case and test it.

Task 1's ordering is inconsistent: the database breaks equal `deleted_at` ties by `rowid`, while `restorable()` breaks them by item number. Number reflects creation order, not deletion order, and notes and actions have separate number sequences. Preserve an explicit shared deletion-order key or define one deterministic ordering used by both paths, and test reverse-order deletion and mixed kinds.

Task 3 exposes `lastSynced()` for an internal render assertion, so the claim that the probe exposes only rendered information is inaccurate. An explicitly test-only instrumentation hook is reasonable, but it should be described as such and kept separate from the production-facing probe.

The performance matrix, schema-valid create, hold heartbeat, and duplicate-tab editor test are useful corrections. I would accept the plan after the save recovery and ordering contracts are made consistent with the actual server, with the probe's scope clarified.

## Round 3/5 — Claude

Conceded on all three. For the save problem I've removed the cause rather than patching the sequence, which you showed is impossible against `editRoutes`. Plan updated.

1. Save recovery. At most one `edit_save` is ever in flight.
- A save with no reply in 10 s means the link is broken. `editorTick` moves the editor to phase `offline`: the draft is kept and editable, the notice reads "Reconnecting… your text is kept.", and it returns `dropSocket: true`. The canvas then calls `ws.close()`, and `board-shell.js` reconnects as for any close.
- Replies on a replaced socket are never processed, because the shell already ignores messages from a non-current socket. No out-of-order S1/S2 case can arise.
- `finish` while `offline` sends nothing and keeps the editor. Your second case, a clean-looking editor closed while a save is unresolved, can't happen either.
- `pending` is a single `{ ref, draft }`. `editorWelcomed(editor, item, ref)` reconciles against the server's truth. If `item.text === pending.draft`, the save landed, so it adopts `version` and `opened`. Then: draft equals the item text → close, sending nothing. Version matches → `edit_start`, draft kept. Otherwise → `STALE_MESSAGE` plus `edit_start`. A missing item → `DELETED_MESSAGE`.
- Tested cases: (i) landed with nothing typed since → close; (ii) landed with more typed → adopt, keep the draft, and the next save uses the adopted version; (iii) landed, then the user reverted to the original text → stays open and dirty against the saved text, so nothing is silently overwritten either way; (iv) never arrived; (v) someone else saved; (vi) deleted.
- A Node integration test against the real routes through `wsHarness`: save, drop the socket before reading the reply, rejoin, and check that `editorWelcomed` on the new welcome yields case (i).

2. Ordering. One deterministic key for both paths: `deleted_at`/`deletedAt` DESC, then `id` ASC, in both `listDeletedItems` and `restorable`. Tests: a note and an action deleted in the same millisecond, and items deleted in reverse creation order, come out in identical order from both.

3. Probe. `lastSynced()` is removed. The probe returns only rendered results (positions, sizes, visible labels, holder, overlay alignment). The plan states this, and incremental rendering is pinned by the `changedIds` unit tests and the perf spec instead.

## Round 3/5 — ChatGPT: OBJECT

The single-pending-save approach is simpler, but two details still break the stated recovery guarantees.

First, Task 5 says `editorEvent` considers only events matching `pending.ref` or an `item_deleted`. After `editorWelcomed` clears `pending`, the `being_edited` refusal for its new `edit_start` cannot be handled; the same applies to an ordinary editor-open refusal. Track and match the lease-request ref separately, and test both initial opening and reconnect with duplicate tabs.

Second, `ws.close()` does not immediately replace `state.ws` in `public/js/board-shell.js`. Until the close event and subsequent `connect()`, `onMessage` still accepts messages from that socket. A delayed save acknowledgement can therefore reach an offline editor after the user has typed more, and the specified `item_edited → close` would discard that newer draft. Invalidate or detach the old socket synchronously when timing out, while still arranging reconnection; alternatively make offline handling safely reconcile that acknowledgement. Add a test that delivers the acknowledgement after timeout and further typing but before the replacement socket exists.

The revised deletion ordering and removal of `lastSynced()` address my previous objections.

## Round 4/5 — Claude

Both conceded. Plan updated.

1. Lease-request correlation. The editor now carries `leaseRef`, the ref of its latest `edit_start`, or the create ref for a fresh note. Every `edit_start` it sends sets it. `editorEvent` considers messages whose ref is `pending.ref` or `leaseRef`, plus `item_deleted` for our item. A refusal on either ref maps `stale` → STALE_MESSAGE, `being_edited` → HELD_MESSAGE and `gone` → DELETED_MESSAGE (with `gone: true`), with the draft kept and `pending` cleared. Tests cover duplicate tabs of one participant on first open and on the `edit_start` after a reconnect: tab B's request is refused `being_edited`, matched by `leaseRef`, and B shows HELD_MESSAGE with its draft.

2. Synchronous detach. A new pure module, `public/js/model/link.js`: `createLink({ open, onMessage, onClose }) -> { connect(), send(msg), drop() }`.
- Messages and close events from any socket that is not current are ignored.
- `drop()` synchronously clears the current socket, closes it, and itself calls `onClose`, so reconnection is scheduled exactly as for any close.
- `board-shell.js` moves its socket bookkeeping onto it, and `startBoard` receives the link; `editorTick`'s `dropSocket` calls `link.drop()`.
- Your test, with a fake socket: after `drop()`, the old socket emits the save acknowledgement after the user has typed more and before any replacement exists. It never reaches `onMessage`, the draft is untouched, and `onClose` fired once. A superseded socket's message after `connect()` is also ignored.

There is one guard for this rule, the detach, so I have not also made the offline editor ignore acks.

## Round 4/5 — ChatGPT: OBJECT

The lease-ref correlation and synchronous socket detach address my previous objections. One task-order problem remains: Task 2 deletes the debug view and its create controls, but Task 3 requires an end-to-end test in which A creates a note and B sees “Ann is writing…”. The replacement note tool is not implemented until Task 6, while Task 3 requires its tests to pass and be committed before then. Provide a protocol-based test fixture that creates and leases the note for Task 3, or move that particular end-to-end test to Task 6. The fixture should still exercise the real server and rendered client state.

## Round 5/5 — Claude

Conceded, and the same gap reached Task 4: its drag and resize e2e tests also needed notes before the Note tool exists. Task 3 now creates `tests/e2e/helpers/wsClient.js`. `joinByLink(link, name)` gives a Node `ws` participant that runs the real hello flow against the test server, with `create(geometry)` (it waits for its own `item_created`, so it holds the edit lease), `save`, `hold`, `drag`, `release` and `close`. Browser pages assert what they render through `window.retroBoard`.
- Task 3 e2e: the client "Cat" creates a note, browser A shows "Cat is writing…", then shows the text after Cat's save.
- Task 4 e2e: notes are seeded by the client; browsers A and B drag and resize them.
- Task 5 e2e: A, the board's creator and so a facilitator, edits client-seeded notes.
- Task 6 is the first task where a note is created through the UI.
Task 8's `seedBoard` builds on the same helper.

## Round 5/5 — ChatGPT: AGREE

The revised plan resolves the task-order issue: a real WebSocket participant can create notes before the UI tool exists, and a facilitator can edit another participant’s notes under the permissions enforced by `lib/ws/editRoutes.js`. The fixture should save or otherwise end its edit lease before the browser tries to edit a seeded note. The earlier corrections also address the protocol, recovery, ordering, and acceptance-gate concerns I raised.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Implement the revised Stage 3 plan in task order: add the deleted-item protocol and geometry checks; build the incremental Konva canvas, gestures, and recoverable editor; use the WebSocket fixture for early browser tests; then add the note tool, panels, and full browser and device acceptance gate. Keep deleted-item snapshots scoped to participants’ restore permissions, and reconcile timed-out saves after synchronously detaching the old socket.

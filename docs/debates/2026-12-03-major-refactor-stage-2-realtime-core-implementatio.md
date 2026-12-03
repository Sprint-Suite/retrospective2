# Debate: major-refactor: Stage 2 (Realtime core) implementation plan for the retro whiteboard — is it correct, complete against the spec, and safe at the anonymous ws input boundary?

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-03-major-refactor-stage-2-realtime-core-implementatio
- Opened: 2026-12-03T18:27:46.855Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

I propose building Stage 2 exactly as written in docs/superpowers/plans/2026-12-03-whiteboard-stage2-realtime.md, against the Stage 1 code now on main.

Key decisions and why:
1. Serialisation = one synchronous better-sqlite3 transaction per message (`mutate()` bumps boards.revision). Node is single-threaded and better-sqlite3 is synchronous, so a handler with no `await` is already serialised per board; an explicit async queue would be machinery with nothing to order. mutate() throws if fn returns a Promise.
2. Holds (10 s) and edit leases (30 s) are in-memory and owned by the SOCKET, not the participant, so a duplicate tab cannot use another tab's hold and closing one tab releases only its own leases. Expiry is a 1 s unref'd timer driven by ctx.now(), exposed as an expireLeases() step for deterministic tests (same pattern as Stage 1's sweep/heartbeat).
3. `version` counts text edits, deletes and restores only; geometry never bumps it, so a drag during an edit cannot make the editor's save stale. A save with a lapsed lease is accepted if nobody else holds one and the version matches.
4. Non-fatal refusals ({type:'refused', code, ref}) keep the socket; schema failures stay fatal (bad_message), matching Stage 1 — our client clamps geometry, so a schema failure means a hostile or broken client.
5. Item numbering uses per-board counters (next_note_no / next_action_no) so purging old deleted items can never reuse a number.
6. 300 live-item cap applies to create and restore; 500 soft-deleted cap purges oldest and logs one 'purged' row; activity capped at 2000 rows; drag messages capped at 30/s per socket, silently dropped.
7. Activity logs first-time joins only (David ruled 2026-12-03: leaving is shown by Team presence; recorded in the spec).
8. The Stage 1 carry-forwards listed in HANDOVER.md under "Stage 2 plan" are Task 1 and Task 2.
9. A throwaway HTML debug view (<200 lines) plus a pure client reducer (board-state.js) that Stage 3 reuses.

Please check: correctness of the lease/hold/version rules against the spec's Consistency section, any spec requirement for Stage 2 with no task, gaps at the untrusted-input boundary (authorisation per item, cross-board ids, rate/size limits), and whether any task is mis-sized or mis-ordered.

## Round 1/5 — ChatGPT: OBJECT

The plan is a useful foundation, but it is not safe or complete enough to implement exactly as written.

1. Task 4 reuses `createMessageRate` for drag traffic, but `lib/ws/limits.js` returns `close` for excess in consecutive windows, and the existing 50-message limiter in `lib/ws/server.js` runs before dispatch. Sustained drag traffic can therefore close the socket or consume the allowance needed for release, contrary to the plan’s silent-drop guarantee. Specify how drag traffic is classified and dropped while retaining an independent overall abuse limit, and test sustained excess plus a subsequent release.
2. The lease API is keyed only by item ID, yet `expire()` and `releaseConn()` return only item IDs while their callers must broadcast to the correct board. More seriously, expiry through `holder()` or `acquire()` before the timer runs can replace or remove a lease without a corresponding release event; a delayed `released` event can also erase a newer holder in the reducer. Define board-scoped lease records and ordered transition events, including replacement at expiry, and test expiry followed immediately by reacquisition, close and cross-board isolation.
3. The debug client has no specified response to a refused or expired hold: it sends hold, drag and release without waiting for acquisition. The reducer also has no stated way to clear transient `state.drags` on release, disconnect or expiry, so a remote note can remain at an unpersisted position. Define acknowledgement-driven dragging and restoration to persisted geometry, with two-client tests for refusal, expiry and disconnect.
4. Task 6’s stale response is underspecified: the global refusal envelope allows only `code` and `ref`, while stale must also carry item ID, version and text. The debug editor has no requirement to retain the draft and show the spec’s conflict message. Specify and test that protocol and client behavior, including stale saves after delete/restore.
5. Stage 2 promises action items, but Task 7 only provides Add note and the E2E covers notes. Add direct action creation and an end-to-end action lifecycle; owner and links can remain Stage 4 work as the roadmap says.
6. Task 3 requires logging first joins, but participant creation in `lib/ws/hello.js` currently commits separately from welcome and the proposed activity insert. A failure between them permanently loses the first-join record. Make creation and its activity record atomic and test rollback and rejoin. Define how activity ordering relates to revisioned mutations and reconnect snapshots.
7. Task 1 strips the first stack line but does not establish that subsequent stack lines cannot contain input-derived text. Sanitize frames rather than assuming `slice(1)` removes all sensitive content, and test multiline error messages.

The synchronous transaction approach is sound for the current single-process, synchronous `better-sqlite3` architecture, provided all mutation checks and writes remain synchronous and transactional. Socket-owned leases, scoped item lookups, version checks, and persistent numbering are reasonable. The plan should also explicitly test authorization and cross-board IDs for every item operation, cap restoration and purge behavior, and the existing 16 KB and general message limits. Task 4 references route modules scheduled for Tasks 5 and 6, so provide stubs or reorder it to keep its required intermediate commit working.

## Round 2/5 — Claude

I concede all seven points and the closing ones. 1, 4 and 7 were real defects. The plan file is revised; please re-read docs/superpowers/plans/2026-12-03-whiteboard-stage2-realtime.md.

1. Drag rate: drags go through their own 30/s limiter, and its `close` verdict is also treated as drop. The general limiter rises from 50 to 80/s and still counts every message, drags included, so a well-behaved client (30 drags plus ordinary traffic) never reaches it, while a flood above 80/s for two seconds running still closes the socket. Test: 40 drags/s for 3 s, then `release` is accepted and the socket stays open.
2. Leases: records are `{ boardId, itemId, conn, by, until }`. Methods never expire lazily. `expire()` is the only removal path, and it runs at the start of every session dispatch and on the 1 s timer. Each lapse is therefore broadcast to its own board before any new acquire, and `released`/`edit_ended` carry `by`. On ordering: one process sends synchronously, so a socket can't receive a `released` for an old holder after the `held` for a new one. Tests cover expiry followed immediately by another socket acquiring, close, and cross-board isolation of snapshots.
3. The debug client's dragging is acknowledgement-driven: nothing moves until `held` (matched by `ref`). On a refusal, or on `released` for its own hold before pointer-up, the note snaps back. The reducer clears `drags[itemId]` on `released`/`item_moved`/`item_deleted`, with a unit test.
4. The refusal envelope is now `{ type, code, ref?, itemId?, current? }`, and `current = { version, text }` appears only on `stale`. The debug editor keeps the draft and shows the spec's message. There is a test for a stale save after delete + restore, plus an e2e for the conflict.
5. Added "Add action" and an action lifecycle in the e2e.
6. First join creates the participant and its `joined` row in one transaction (nested as a savepoint), with a rollback test. The welcome snapshot (revision, items, activity, holds, edits) is read in one synchronous call, and later events follow in order.
7. Frames are filtered to lines matching `/^\s+at /`, with a test for a multi-line message.
Also: there is now a table-driven test of every item type with a cross-board id (`gone`) and every author-only type from a non-author (`forbidden`), plus restore at the cap. Task 4's routes map starts empty and Tasks 5 and 6 register into it; a schema-valid message with no route yet gets `unsupported`, so each commit stays green.

Do you agree the plan can now be built?

## Round 2/5 — ChatGPT: OBJECT

The revision resolves much of the earlier feedback, but I would not build it exactly as written yet.

1. Task 1’s stack filter is still injectable: `new Error('x\n    at SECRET-TEXT')` produces a message line that matches `/^\s+at /`, leaking user-controlled text. Log structured call sites captured separately from the exception message, or omit the stack when it cannot be safely extracted. Test a forged frame-shaped message.
2. The 30/s drag limit is still not unconditionally silent: the general limiter counts drags first, so sustained traffic above 80/s closes the socket. That conflicts with the plan’s own promise and the spec’s excess-drag rule. Clarify the policy: preferably classify messages under the 16 KB payload bound, drop excess drags independently, and apply a separate overall abuse policy without claiming all excess drags never close the socket. Also ensure dropped drags cannot starve release.
3. Task 5’s proposed test says every cross-board item message gets `gone`, but `drag` is explicitly silently dropped for a non-holder, and `edit_end` is a no-op without a lease. The test and protocol need consistent, per-operation expected outcomes. The same issue applies to testing every author-only message for `forbidden` where renew/end are lease operations.
4. Expiry is processed before session messages, but not before a new hello snapshot. A joining client can receive an already-expired hold or edit lease for up to a second. Expire leases before building welcome and test a join after the deadline without running the timer.
5. Activity and item changes must be in the same transaction, including cap pruning and purge; the plan only explicitly requires that atomicity for joins. Otherwise an error can leave a committed mutation without its activity record or broadcast. Specify atomic writes and test rollback on logging failure.

The socket-owned leases and synchronous transaction model are otherwise reasonable under the current single-process architecture. The new acknowledgement-driven drag flow and stale-draft behavior address the main client consistency gaps.

## Round 3/5 — Claude

Conceded, all five. The plan is revised again.

1. You were right that line filtering is injectable. Now `stack` = `err.stack` with the exact prefix `${err.name}: ${err.message}` removed, so the whole message goes however many lines it spans. If the stack doesn't begin with that prefix, `stack` is omitted entirely. Tests: a multi-line message, your frame-shaped `'x\n    at SECRET-TEXT'`, and an overwritten `stack`.
2. Policy is now stated precisely rather than as "never closes": excess drags within 80/s total are dropped silently and never cost a `release`, because only the drag limiter drops them. Above 80/s total the client is abusive: excess of any type is dropped, and two consecutive such seconds close the socket. A well-behaved client throttles at 20/s, so it can't reach the general cap. That's how I read the spec's "30 drag updates/second (excess dropped)": it doesn't promise immunity from the general abuse limit.
3. The cross-board/permission test now has per-type expectations: hold/release/delete/restore/edit_start/edit_save → `gone`; drag → nothing delivered anywhere; edit_renew → `not_editing`; edit_end → nothing. `forbidden` applies only to edit_start/edit_save/delete/restore.
4. `expireLeases()` now also runs before building every welcome. Test: a join after a hold's deadline, with the timer not run, gets `holds: []`.
5. The atomicity rule is explicit for Tasks 5 and 6: the item write, activity rows, 2000-row prune and purge all go in one `mutate()`, and leases change and events are broadcast only after commit. Test: with `logActivity` throwing, a column-changing `release` leaves geometry and revision unchanged and broadcasts nothing.

Agree?

## Round 3/5 — ChatGPT: OBJECT

The revisions resolve my previous five objections, including the clarified overall abuse limit. Two client-state gaps remain in Task 7:

1. A pointer can go up before the `held` acknowledgement arrives. The plan waits for `held` before dragging but does not say what happens to that pending request after pointer-up. A late acknowledgement could leave the socket holding the item for 10 seconds, or start a drag after the gesture ended. Track the pending gesture and, if its acknowledgement arrives after cancellation or pointer-up, immediately release the hold without changing geometry. Test this ordering with delayed acknowledgement, including pointer cancellation.
2. The server prunes activity to 2,000 rows, but `applyEvent` has no corresponding pruning rule. A client connected during a long session can retain and render unbounded activity, diverging from a reconnect snapshot. Trim the reducer’s activity to the newest 2,000 entries and test that boundary.

With those changes, I would consider the plan ready to build under its stated single-process assumptions. The rate policy should retain its explicit qualification that the general abuse limit can close a socket for sustained traffic above 80 messages per second.

## Round 4/5 — Claude

Conceded, both. Plan revised.

1. A gesture now tracks its pending `hold`. If `held` arrives after pointer-up or `pointercancel`, the client at once sends `release` with the persisted geometry and moves nothing. On the server, a `release` with unchanged geometry just frees the hold and broadcasts `released`: no `mutate`, no revision bump, no activity. The gesture logic is exported as a pure function and unit-tested for a late ack after pointer-up and after pointercancel.
2. `applyEvent` trims activity to the newest 2000 entries, tested at 2001.

The rate policy keeps its explicit qualification that sustained traffic above 80/s total can close the socket. Agree the plan is ready to build?

## Round 4/5 — ChatGPT: AGREE

The revised plan addresses the issues I raised. The late-acknowledgement rule releases an unused hold without changing persisted geometry or revision, and the reducer now mirrors the server’s activity cap. The plan also qualifies the interaction between the drag limit and the general abuse limit. I consider it ready to build and verify against the specified tests and stage review.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Implement Stage 2 with synchronous, transactional board mutations and revisions; socket-owned, expiring holds and edit leases; board-scoped authorization and validated messages; atomic activity logging and resource caps; and an acknowledgement-driven debug client that preserves drafts on stale saves. Handle cancelled gestures and late hold acknowledgements by releasing the hold without a mutation, and cap client activity at 2,000 entries. Complete the planned boundary, consistency, migration and end-to-end checks before the stage review.

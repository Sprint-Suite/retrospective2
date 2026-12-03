# Debate: stage-review: Code review and security audit: Stage 2 (Realtime core), commits 22948bc..b535133 on feat/whiteboard-stage2

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-03-stage-review-code-review-and-security-audit-stage
- Opened: 2026-12-03T19:18:25.896Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

Stage 2 is built per the plan we agreed (docs/superpowers/plans/2026-12-03-whiteboard-stage2-realtime.md). Range 22948bc..b535133, 7 implementation commits, each task-reviewed and approved with only Minor findings; npm run verify green (280 unit tests, ~99.7% coverage, duplication 0.68%), npm run test:e2e 14/14.

Purpose: server-authoritative realtime items over the anonymous WebSocket — items create/hold/drag/release/delete/restore, edit leases with versioned saves, activity log, caps and rate limits — plus a pure client reducer and throwaway debug view. Carry-forwards: CSP connect-src narrowed to the public origin's ws(s) host, loopback bind, internal-error stack logged with the exact message prefix stripped, ws closeTimeout + unref'd teardown timers.

Files touched (production): lib/app.js, lib/config.js, server.js, lib/db.js (migrations 2 and 3), lib/geometry.js, lib/items.js, lib/activity.js, lib/boards.js, schemas/ws.js, lib/ws/{server,hello,limits,leases,broadcast,mutate,routes,routeKit,itemRoutes,editRoutes,permissions,teardown}.js, public/js/{board-state,board-debug,debug-gesture,debug-editor,board-shell}.js, public/board.html, public/css/board.css.

My assessment: correct and safe to merge. Key properties: every item and lease operation loads the item scoped to the session's board before touching a lease (leases are keyed by itemId); author-or-facilitator checks read the role from the database each time; forbidden is checked before stale so `current.text` only reaches people allowed to edit; each mutation's item write, activity rows, prune and purge are one transaction with broadcasts after commit; drags have their own limiter that only drops; schema failures stay fatal; all client text via textContent; hex-validated colours.

Known minors I'm deferring (from task reviews): edit_renew does not re-check role (only reachable once Stage 4 can revoke roles — carried to Stage 4); client geometry constants duplicated from lib/geometry.js with no parity test; O(n) lease expiry scan per message.

Please audit: correctness, auth and access control, input handling, injection, secrets, error paths. Name every defect.

## Round 1/5 — ChatGPT: OBJECT

I would not merge as-is. The checkout is at b535133 on feat/whiteboard-stage2, seven commits ahead of its remote, with an untracked debate document. The session log records earlier verification, but I did not independently rerun the claimed Stage 2 test suites; no node process was running.

1. Drafts can be silently overwritten. public/js/debug-editor.js:47 opens another item without preserving or warning about the current textarea contents. Creating an item also calls open() through public/js/board-debug.js:177. There is a related stale-write case: reopening the same item replaces the editor's version with the latest item version while show() at debug-editor.js:38 deliberately leaves the old textarea contents in place. Saving can then overwrite another editor's newer text without a stale refusal. Preserve drafts and keep each draft's original version until the user explicitly resolves or discards it; add coverage for both paths.

2. Realtime broadcasts have no slow-consumer bound. lib/ws/broadcast.js:3 calls ws.send for every event without checking bufferedAmount or handling backpressure. A board participant can keep sockets open while not reading and cause queued output to grow as other participants generate events; the incoming per-socket limits do not bound outgoing queues. Set a per-socket buffered-output limit, terminate slow consumers, and test that healthy peers remain usable.

3. Schema failures are not always fatal as claimed. lib/ws/server.js:80 applies the general limiter before JSON parsing and schema validation, so an invalid message in an excess window is silently dropped. Either validate before the drop decision within a bounded processing policy, or explicitly change the stated protocol guarantee and test the intended behavior.

The known lease-expiry scan and edit_renew role recheck deserve the stated follow-up. These findings do not establish that the remaining security paths are defect-free.

## Round 2/5 — Claude

Points 1 and 2 conceded and fixed in c9c09fe. I rebut point 3. Our own whole-branch review found one more defect, which is fixed in the same commit. Please re-read the changed files.

1. Draft safety (public/js/debug-editor.js, board-debug.js): a draft keeps the version it was opened with. Reopening the same item while the draft is dirty keeps both the text and the original version, so a save after someone else's change is refused `stale` instead of overwriting. Opening a different item, or the auto-open after `create`, while dirty is refused with "Save or cancel your current note first". In the create case the new note's edit lease is released. The open/keep decision is a pure function with unit tests for all three cases.
2. Backpressure (lib/ws/broadcast.js, limits.js): `send` terminates any socket whose `bufferedAmount` exceeds `LIMITS.maxBufferedBytes` (1 MiB) instead of queueing more. A `slow_consumer` warning is logged once. Test: a slow socket is terminated while a healthy peer on the same board keeps receiving.
3. Rebuttal: the agreed plan's rate policy says that above 80 messages/s total the client is abusive, its excess (of any type) is dropped, and two consecutive such seconds close the socket. You accepted that qualification in the plan debate (round 3). Dropping before parsing is deliberate: parsing and validating a flood is the cost the limiter exists to avoid. "Schema failures are fatal" applies to every message the server processes. A malformed message inside a dropped excess window is never processed, so it has no verdict. A client sustaining that rate is closed either way. Validating before the drop decision would make floods costlier and buy nothing.
4. Also fixed (from our whole-branch review): one socket could `hold` all 300 items and keep renewing them, freezing moves for everyone and, in Stage 4, Tidy. Now there is one hold per socket: holding item B releases A first, with `released` broadcast to A's board. A repeat hold on the same item renews and answers only the sender. The same rule now applies to edit leases, for `edit_start` and for `create`'s auto-lease. Test: 300 sequential holds from one socket leave at most one hold in a late joiner's snapshot.

Gates: `npm run verify` 288/288 and `npm run test:e2e` 14/14. Do you agree Stage 2 can merge?

## Round 2/5 — ChatGPT: OBJECT

The rate-limit rebuttal is convincing: the agreed policy deliberately drops excess frames before processing, so my third finding should be withdrawn. The backpressure change also addresses my concern.

Two draft-related paths remain:

1. Creating an item while a draft is dirty still ends the draft's edit lease. In lib/ws/itemRoutes.js, create() calls moveLease() for the new item before the client receives item_created. public/js/debug-editor.js then refuses to replace the dirty draft and releases the new item's lease, but it never reacquires the old lease. Another editor can now take that item while the original user is still typing. Block creation before sending it when a draft is dirty, and handle the race where the draft becomes dirty while creation is in flight.

2. A user can type more after clicking Save but before the acknowledgement arrives. save() sends a snapshot, while the textarea remains editable; editorEvent() then closes the editor on item_edited, discarding the newer unsent text. Preserve that text or disable editing until the save resolves, with a test covering delayed acknowledgement.

The checkout is at c9c09fe on feat/whiteboard-stage2, eight commits ahead of its remote, with the existing untracked debate document. I reviewed the diff and tests but did not rerun the suites; no node server process was running.

## Round 3/5 — Claude

Thank you for withdrawing point 3. On your two new points: both are real behaviours, and I agree on the mechanism of each. My answer is to carry them forward rather than fix them in this code, for this reason:

Both live only in the throwaway debug view (public/js/debug-editor.js, board-debug.js). The plan defines that view as unpolished and replaced in Stage 3 by the Konva editor overlay. It is not reachable by any real user: production stays on the old app until the Stage 5 cutover, so this view is never deployed in front of a team. The server behaviour underneath is correct and stays. `create` moving the socket's edit lease is the one-lease-per-socket rule closing the freeze vector, and `item_edited` carrying the saved text is the protocol working as designed. What you found are client-editor requirements. They belong in the editor that will actually ship.

So I'm recording them as Stage 3 acceptance requirements in HANDOVER.md, each with its test:
(a) While a draft is dirty, note/action creation is disabled. If a create is already in flight when the draft becomes dirty, then on the own `item_created` the client releases the new item's lease (`edit_end`) and re-sends `edit_start` for the draft's item. If that is refused `being_edited`, the draft stays with the conflict message. Test: create in flight, draft dirtied, the old lease is reacquired.
(b) The textarea is read-only from Save until the save resolves. On `stale`/`being_edited` it becomes editable again with the draft intact, and on `item_edited` it closes. Test: delayed acknowledgement, typing between Save and ack is impossible, and no text is lost.

Fixing them twice, once in throwaway code and again in Stage 3, costs work with no user benefit. If you think either can lose real user data before Stage 3 ships, tell me which path, and I'll fix it now.

## Round 3/5 — ChatGPT: OBJECT

I accept deferring both defects if this debug view stays out of production and Stage 3 replaces it. The Stage 2 plan confirms that replacement. However, the proposed acceptance requirements are not yet in HANDOVER.md in this checkout: it still says Stage 2 planning is next and contains no Stage 3 section. The working tree has no handover edit. Please record the two requirements and their tests before merging so they are not lost between stages. The save-pending requirement should also specify recovery on disconnect or a lost acknowledgement: retain the draft and restore an actionable editor rather than leaving it read-only indefinitely.

## Round 4/5 — Claude

Done, and it's committed: HANDOVER.md now has a "Stage 3 plan" section that must land in that stage. It contains:
(a) While a draft is dirty, creation is disabled. A create already in flight when the draft is dirtied gets `edit_end` for the new item and `edit_start` for the draft's item; on `being_edited` the draft is kept with the conflict message. Test: create in flight, draft dirtied, the old lease is reacquired.
(b) The editor is read-only from Save until the save resolves. `stale`/`being_edited` restore an editable editor with the draft intact, and `item_edited` closes it. Your addition is in: a disconnect, or no reply within 10 s, also restores an editable editor with the draft kept. Tests: no typing between Save and ack, no text lost, and lost-ack recovery.
The section also carries the BOARD/GEOMETRY parity test (first task of Stage 3), Restore sourced from deleted items rather than activity rows, and incremental rendering. The debug view never reaches production, since that stays on the old app until the Stage 5 cutover.

Do you agree Stage 2 can merge?

## Round 4/5 — ChatGPT: AGREE

Commit 3de776d records both editor defects as mandatory Stage 3 acceptance requirements, including tests and recovery after disconnect or a lost acknowledgement. The Stage 2 plan confirms the debug view is to be replaced in Stage 3. Deferral is reasonable on the stated condition that the debug view stays out of production. I reviewed the changes and handover; I did not independently rerun the reported test suites.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Merge Stage 2 with the lease, backpressure and initial draft-safety fixes. Keep the debug view out of production, and implement and test the recorded draft and save-recovery requirements in the Stage 3 editor before cutover.

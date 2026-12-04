# Whiteboard Stage 4 — Facilitator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A facilitator can run a whole retro end to end: Tidy and Undo tidy, actions with owners and links to notes (Create action, drag into Actions, drop onto an action), a shared countdown timer with a chime, and moderation: Remove a person, Lock the board, Share a fresh team link, Regenerate the facilitator link.

**Architecture:** Server first (Tasks 1–6), then client (Tasks 7–10). Board-level state (lock, Tidy-undo availability, timer) travels as one `board` object, in `welcome` and in a `board` event broadcast whenever any part of it changes. The Tidy-undo snapshot lives in `boards.tidy_undo` and is **cleared explicitly** by every geometry or membership change (hold acquisition, create, delete, restore), not by revision comparison: text edits bump `revision` and must not invalidate undo. Actions are `items` rows with `kind = 'action'` plus an `owner` text column and a `links` table that keeps the source note's number, so a purged note still reads `#14 (deleted)`. Every route that sends an item uses one `wireItem` function, so an action never reaches a client without its links. Moderation operations are single synchronous transactions; their new secrets go only to facilitator sockets through a `secrets` event. The client gains a state-listener seam in `board-canvas.js` so banner panels (timer, facilitator controls) read state and send messages without growing that file.

**Tech Stack:** as Stage 3 — Node 20, express 4, ws 8, better-sqlite3 12, zod 4; node:test + c8; Playwright 1.64.1; Konva 10.12.0 (vendored). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` · **Roadmap:** `docs/superpowers/plans/2026-12-03-whiteboard-roadmap.md` · Stage 1–3 plans (their Global Constraints still apply) · carry-forwards in `HANDOVER.md`.

**Branch:** `feat/whiteboard-stage4` from `main` at `9036976`.

## Global Constraints

- Thresholds as Stages 1–3 (30-line functions, cyclomatic 10, cognitive 15, 4 parameters, 400-line files, <3% duplication, ≥80% coverage). Deviations by ADR in `docs/adr/`, never inline disables. Gate: `npm run verify`, plus `npm run test:e2e`.
- Facilitator-only operations (`tidy`, `untidy`, `timer`, `remove_participant`, `lock`, `share`, `regenerate_facilitator`) check `conn.session.isFacilitator` (database read) and refuse `forbidden` otherwise. The client hides their controls, but the server is the authority.
- **Tidy layout:** each column's live items (by `columnOf`) in creation order (`created_at`, then `rowid`), resized to **180×130**, two per row: `x = col × 400 + 13 + (i mod 2) × 194`, `y = 72 + floor(i / 2) × 146`. Tidy is refused `busy` with `count` (live holds on the board) while any hold exists; refused `nothing` when no item would change.
- **Tidy undo** is available from a `tidy` until the first of: any `hold` acquired, `create`, `create_action`, `delete`, `restore`, or an `untidy`. Clearing it and the triggering change happen in the same synchronous handler, and a `board` event follows. `untidy` with nothing to undo is refused `no_undo`.
- **Timer:** states `idle | running | paused`; default duration **5:00**; `set` accepts 10 s–60 min in whole seconds; `add_minute` adds 60 s, capping the remaining time at 60 min. The server stores `endsAt` (running) or `remainingMs` (paused); clients count down locally using `serverNow` to correct their clock. A running timer past `endsAt` displays `00:00` flashing; nothing locks.
- **Actions:** `owner` is free text, trimmed, ≤ **60** chars (picked from Team fills the name); ≤ **20** links per action; a link's source must be a live note on the same board at link time. Anyone may create an action, link or drop a note onto one; only the action's author or a facilitator may set the owner or unlink (as text edit).
- **Lock** sets `locked = 1` and replaces `team_hash` with the hash of a discarded random secret. **Share** on a locked board issues a fresh team secret (the board stays locked; only the new link admits newcomers). Participant tokens always rejoin, locked or not. A member hello on a locked board whose team secret does not match is refused `locked`, not `invalid`.
- **Regenerate facilitator link:** new secret, `facilitator_gen + 1`, the requester re-stamped in the same transaction and sent the secret. Every other facilitator's session **ends** (spec): their role is gone in the same transaction and their sockets close with `error`/`role_revoked`; their participant token still rejoins them as a member. **Removing a facilitator** regenerates the same way but re-stamps every remaining facilitator and sends the new secret to all of them that are online.
- **Link generations:** `board.linkGen = { team, facilitator }` (`boards.team_gen`, `boards.facilitator_gen`) is in every `board` object; the client stores the generation with each secret it holds and drops a secret whose generation no longer matches, so Invite and Copy facilitator link never show a dead link. Share (locked board) and Regenerate are the recovery. **A secret gets a generation only from proof of that secret itself:** a `secrets` event, or a `links_checked` reply saying it matches. A welcome proves nothing about a secret the hello did not carry, so a fragment's team secret and any stored secret without a current generation (including Stage 3 storage) stay unverified, and their buttons hidden, until checked. A facilitator link without a current team secret is `#f=…` alone, which the join page accepts.
- **Remove** sets `removed = 1`, ends the person's holds and edit leases at once, closes all their sockets with `error`/`removed`, and keeps their notes. A facilitator cannot remove themself (`forbidden`). Order inside the handler: the transaction (revocation and any rotation) commits first, then the removed person's sockets close, then `secrets` go to facilitators read back from the database. `isFacilitator` also requires `removed = 0`.
- Secrets travel only in the `secrets` event, only to sockets of current facilitators, never in `board`, `team`, activity, logs or broadcasts.
- New activity kinds: `tidied`, `untidied`, `timer_started`, `timer_paused`, `timer_reset`, `removed` (detail `{ name }`), `locked`, `link_issued`. An action created from a note logs `created` with detail `{ from: '#14' }`. Owner changes, links, `set`/`add_minute` and regenerations are not logged.
- Polish: Tidy and Undo fly notes to their positions with a **25 ms** stagger, 350 ms ease-out each; a link click reveals and flashes its source (two 300 ms stroke pulses); a dragged note over an action rings that action; reduced motion makes all of it instant (the flash becomes one static 600 ms highlight).
- All user text (owner, link excerpts, names in confirmations) reaches the DOM through `textContent` and the canvas through `Konva.Text`.

## Review Focus

1. **A facilitator is demoted or removed while editing someone else's note** — the lease ends at once with `edit_ended`, the editor keeps the draft with "You can no longer edit this note; copy your text" and Save disabled. (Tasks 1, 6, 7.)
2. **Tidy races a drag** — Tidy while a note is held is refused with the count; a hold acquired right after Tidy removes Undo for everyone in the same tick. (Task 3.)
3. **Timer seen from a skewed clock, a late joiner or a reload** — every client shows the same remaining time within 1 s, and nobody hears a chime for a timer that ended before they arrived. (Tasks 4, 7.)
4. **Someone opens an old team link after Lock** — they see "This board is locked"; existing members reload straight back in; the freshly Shared link admits a newcomer. (Tasks 1, 6.)
5. **A note is dragged into Actions on a full board** — `board_full`; the note flies back to where it was and a toast says why. (Tasks 5, 9.)

---

### Task 1: Carry-forwards — presence, `edit_renew`, locked hello

**Files:** Modify `lib/ws/presence.js`, `lib/ws/editRoutes.js`, `lib/ws/hello.js`; Test `tests/ws-hello.test.js`, `tests/ws-edit.test.js`, new `tests/presence.test.js`.

**Interfaces:** Produces `endForbiddenEdit(ctx, conn, itemId) -> boolean` in `editRoutes.js` (releases the lease, broadcasts `edit_ended`, refuses the holder `forbidden`; true when it did). Task 6 reuses it.

- [ ] **Step 1:** Tests: `Presence` counts (`socketCount`, `isOnline`, `onlineCount`) ignore sockets whose `readyState !== OPEN` (fake ws objects); a participant with 3 sockets of which one is `CLOSING` is admitted a fourth; `edit_renew` from a participant whose facilitator role was revoked (bump `boards.facilitator_gen` in the db) on another's note gets `refused`/`forbidden`, and everyone gets `edit_ended`; on a locked board (`UPDATE boards SET locked = 1`) a member rejoin with its token is welcomed, a team hello with the right secret is welcomed, a team hello with a wrong secret gets `error`/`locked`. Replace the existing "refuses … member rejoins" test.
- [ ] **Step 2:** `node --test tests/` → new tests FAIL.
- [ ] **Step 3:** Implement: Presence filters on `ws.readyState === ws.OPEN` in the three counts (`boardSockets` unchanged); `editRenew` runs `editable()`-style checks, calling `endForbiddenEdit` when the role check fails; `admitHello` maps a credentials failure to `locked` when `board.locked === 1 && helloKind(msg) === 'member'`, and `lockedOut` is deleted.
- [ ] **Step 4:** `npm run verify` → green. Commit `fix: count open sockets only, recheck role on edit_renew, tokens rejoin locked boards`.

### Task 2: Schema, `board` wire object, `wireItem`

**Files:** Modify `lib/db.js` (append migration 4), `lib/items.js`, `lib/ws/hello.js`, `lib/ws/itemRoutes.js`, `lib/ws/editRoutes.js`, `lib/ws/broadcast.js`; Create `lib/links.js`, `lib/ws/boardEvents.js`; Test `tests/db.test.js`, `tests/items.test.js`, `tests/ws-welcome.test.js`, new `tests/links.test.js`.

Migration 4 (append; never edit earlier ones):
```sql
ALTER TABLE boards ADD COLUMN tidy_undo TEXT;
ALTER TABLE boards ADD COLUMN team_gen INTEGER NOT NULL DEFAULT 1;
ALTER TABLE boards ADD COLUMN timer_duration_ms INTEGER NOT NULL DEFAULT 300000;
ALTER TABLE boards ADD COLUMN timer_ends_at INTEGER;
ALTER TABLE boards ADD COLUMN timer_remaining_ms INTEGER;
ALTER TABLE items ADD COLUMN owner TEXT NOT NULL DEFAULT '';
CREATE TABLE links (
  action_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  note_id TEXT NOT NULL,
  note_number INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (action_id, note_id)
);
```

**Interfaces:**
- `lib/links.js`: `addLink(db, action, note, now) -> boolean` (false if already linked), `removeLink(db, actionId, noteId) -> boolean`, `countLinks(db, actionId) -> number`, `linksOf(db, actionId) -> [{ noteId, number }]` (by `created_at`), `linksByAction(db, boardId) -> Map<actionId, links>`.
- `lib/items.js`: `wireItem(db, row)` = `toClient(row)` plus `owner` and, for actions, `links` (notes get `links: []`); `wireItems(db, boardId, rows)` batches through `linksByAction`. Every route and the welcome use these; `toClient` stops being exported.
- `lib/ws/boardEvents.js`: `boardWire(board, now) -> { id, name, expiresAt, locked, tidyUndo, linkGen: { team, facilitator }, timer: { state, durationMs, endsAt, remainingMs }, serverNow }` (`state` is `running` when `timer_ends_at` is set, `paused` when `timer_remaining_ms` is set, else `idle`); `broadcastBoard(ctx, boardId)` sends `{ type: 'board', board }` to every socket on the board.
- `refuse(conn, code, { ref, itemId, current, count })` — `count` added.

- [ ] **Step 1:** Tests: migration 4 applies to a v3 file and to a fresh one; `addLink` twice returns `false` the second time; deleting an action cascades its links; a purged note's link survives with its `note_number`; `welcome.board` has `tidyUndo: false`, `timer: { state: 'idle', durationMs: 300000, endsAt: null, remainingMs: null }` and a numeric `serverNow`; a welcomed action carries `owner: ''` and `links: []`; `item_moved` of a linked action carries its links.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npm run verify` → green.
- [ ] **Step 5:** Commit `feat: schema for tidy, timer, owners and links; board wire object`.

### Task 3: Tidy and Undo tidy (server)

**Files:** Create `lib/tidy.js`, `lib/ws/tidyRoutes.js`; Modify `lib/ws/itemRoutes.js`, `lib/ws/routes.js`, `lib/activity.js`, `schemas/ws.js`; Test new `tests/tidy.test.js`, new `tests/ws-tidy.test.js`.

**Interfaces:**
- `tidyLayout(items) -> [{ id, x, y, w, h }]` (pure; Global Constraints formula; only items whose geometry changes).
- `clearTidyUndo(db, boardId) -> boolean` (true when there was one). `itemRoutes` `hold`, `create`, `delete`, `restore` call it (inside the `mutate` for the last three) and then `broadcastBoard` when it returns true. Task 5's `create_action` does the same.
- Messages `{ type: 'tidy' }`, `{ type: 'untidy' }` (with optional `ref`). Event `{ type: 'items_moved', items: [wireItem], rev }`, then `board`, then the activity entry.

- [ ] **Step 1:** Tests: `tidyLayout` on three notes in Keep created out of positional order places them by creation order at (13,72), (207,72), (13,218); 150 items in one column end at `y = 72 + 74 × 146` and stay inside `maxHeight`; an item already at its slot is omitted. ws: a member's `tidy` → `forbidden`; `tidy` with one note held → `refused` `busy`, `count: 1`; a facilitator's `tidy` → everyone gets `items_moved`, `board.tidyUndo: true`, a `tidied` entry; `untidy` restores every geometry exactly and logs `untidied`; after Tidy, a `hold` by anyone → `board.tidyUndo: false` and `untidy` → `no_undo`; a text `edit_save` after Tidy leaves undo available; two facilitators sending `untidy` back to back → one succeeds, one gets `no_undo`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; the snapshot stored in `tidy_undo` is JSON `[{ id, x, y, w, h }]` of the items Tidy moved. **Step 4:** `npm run verify` → green.
- [ ] **Step 5:** Commit `feat: tidy and undo tidy with explicit undo invalidation`.

### Task 4: Timer (server)

**Files:** Create `lib/timer.js`, `lib/ws/timerRoutes.js`; Modify `lib/ws/routes.js`, `lib/activity.js`, `schemas/ws.js`; Test new `tests/timer.test.js`, new `tests/ws-timer.test.js`.

**Interfaces:** `timerStep(timer, msg, now) -> { timer, log: kind | null } | null` (pure; `null` = nothing changes), where `timer` is `{ durationMs, endsAt, remainingMs }`. Message `{ type: 'timer', action: 'start'|'pause'|'reset'|'add_minute'|'set', durationMs? }` — `durationMs` required for `set` only, an integer multiple of 1000 in 10 000–3 600 000. Replies: `board` event plus the activity entry when `log` is set.

| from \ action | start | pause | reset | add_minute | set |
|---|---|---|---|---|---|
| idle | running, `endsAt = now + duration` · `timer_started` | null | null | duration + 60 s (cap) | idle, new duration |
| running (`endsAt > now`) | null | paused, `remainingMs = endsAt − now` · `timer_paused` | idle · `timer_reset` | `endsAt + 60 s` (cap) | idle, new duration |
| running, ended | running from the full duration · `timer_started` | null | idle · `timer_reset` | running, `now + 60 s` | idle, new duration |
| paused | running, `endsAt = now + remainingMs` · `timer_started` | null | idle · `timer_reset` | `remainingMs + 60 s` (cap) | idle, new duration |

- [ ] **Step 1:** Tests: every cell of the table, including the 60-minute cap; `set` with 9 000, 3 601 000 or 10 500 fails the schema (socket closed `bad_message`); a member's `timer` → `forbidden`; a late joiner's `welcome.board.timer` has the same `endsAt` as the starter's `board` event.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (the route persists through `mutate`). **Step 4:** `npm run verify` → green.
- [ ] **Step 5:** Commit `feat: shared countdown timer`.

### Task 5: Actions — create from a note, links, owner (server)

**Files:** Create `lib/ws/actionRoutes.js`; Modify `lib/items.js`, `lib/ws/routes.js`, `schemas/ws.js`; Test new `tests/ws-actions.test.js`, `tests/items.test.js`.

**Interfaces:**
- `actionSlot(liveItems) -> { x, y, w: 180, h: 130 }` in `lib/items.js`: the first Tidy-grid slot of the Actions column whose rect overlaps no live item; past the board height, below the lowest item in that column (clamped to `maxHeight − 130`).
- Messages: `{ type: 'create_action', noteId }`; `{ type: 'link', itemId, noteId }`; `{ type: 'unlink', itemId, noteId }`; `{ type: 'set_owner', itemId, owner }` (`owner` string ≤ 60 after trim).
- `create_action` behaves like `create` (ref echoed on `item_created`, creator granted the edit lease and `editing` broadcast) and also inserts the link, logs `created` with `{ from }`, and clears Tidy undo. `link`/`unlink`/`set_owner` broadcast `{ type: 'item_updated', item: wireItem, rev }`; an existing link is a no-op with no reply.
- Refusals: `gone` (action or note not live), `not_a_note` (source is an action), `not_an_action`, `board_full`, `link_limit`, `forbidden` (`set_owner`/`unlink` by someone who may not change the action's text).

- [ ] **Step 1:** Tests: `actionSlot` with an empty column → (1213, 72); with that slot taken → (1407, 72); `create_action` from `#3` → an action `A1` at the slot with `links: [{ noteId, number: 3 }]`, an `editing` event for the creator, a `created` entry with `detail.from === '#3'`; at 300 live items → `board_full` and no link row; `link` by a member who is not the action's author succeeds; `link` to an action of another board → `gone`; the 21st link → `link_limit`; `set_owner` by a non-author member → `forbidden`; `set_owner` with 61 chars fails the schema; `unlink` by the author removes it; deleting the linked note leaves the link in the welcome.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npm run verify` → green.
- [ ] **Step 5:** Commit `feat: actions from notes, links and owners`.

### Task 6: Moderation — Remove, Lock, Share, Regenerate (server)

**Files:** Create `lib/moderation.js`, `lib/ws/moderationRoutes.js`; Modify `lib/ws/leases.js`, `lib/ws/routes.js`, `lib/activity.js`, `schemas/ws.js`; Test new `tests/moderation.test.js`, new `tests/ws-moderation.test.js`.

**Interfaces:**
- `lib/moderation.js` (db only, each one transaction): `removeParticipant(db, boardId, participantId) -> { wasFacilitator, name } | null`; `lockBoard(db, boardId) -> boolean` (false if already locked); `issueTeamSecret(db, boardId) -> teamSecret`; `rotateFacilitator(db, boardId, keepIds) -> facilitatorSecret` (bumps `facilitator_gen`, re-stamps `keepIds`).
- `Leases.releaseParticipant(boardId, participantId) -> records`.
- `releaseForbiddenEdits(ctx, boardId)`: for each edit lease on the board whose holder may no longer change the item's text, `endForbiddenEdit` (Task 1).
- Messages `{ type: 'remove_participant', participantId }`, `{ type: 'lock' }`, `{ type: 'share' }`, `{ type: 'regenerate_facilitator' }`. Event `{ type: 'secrets', teamSecret?, facilitatorSecret?, linkGen }` (`teamSecret: null` after Lock) to current facilitators' sockets only. Lock and Share bump `team_gen`.
- `isFacilitator` (lib/boards.js) adds `AND p.removed = 0`.
- `share` on an unlocked board is refused `not_locked` (Invite copies the stored link instead).
- `{ type: 'check_links', teamSecret?, facilitatorSecret? }` (facilitators only, else `forbidden`): reply to the sender alone `{ type: 'links_checked', team: boolean | null, facilitator: boolean | null, linkGen }` (`null` for a secret not sent), compared with `matchesHash`. Never changes state.

- [ ] **Step 1:** Tests: Remove of a member → their sockets get `error`/`removed` and close, their hold is released at once (`released` broadcast before the close), their token's next hello → `invalid`, their notes stay, `team` omits them, a `removed` entry with `detail.name`; removing self → `forbidden`; removing a facilitator B with facilitators A and C online → A and C get `secrets` with a new `facilitatorSecret`, both stay facilitators, the old facilitator secret's hello → `invalid`; Regenerate by A with B also facilitator → A gets the new secret, B's sockets close with `error`/`role_revoked`, B's open edit of a note B did not write ends with `edit_ended` before the close, B's token then rejoins as a member (`isFacilitator: false`) and the old facilitator secret → `invalid`; a removed participant with two sockets: a message already sent by the second socket after the removal changes nothing, and no `secrets` reach either socket; `isFacilitator` is false for a removed facilitator; Lock → `board.locked: true`, facilitators get `secrets` `{ teamSecret: null }`, a `locked` entry, the old team link → `locked`; Share on the locked board → the requester and other facilitators get the new `teamSecret`, a `link_issued` entry, a newcomer joins with it; Share unlocked → `not_locked`; `check_links` after Lock + Share with the old team secret → `team: false`, with the new one → `team: true`; `check_links` from a member → `forbidden`; no `secrets` event ever reaches a member socket.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npm run verify` → green.
- [ ] **Step 5:** Commit `feat: remove, lock, share and regenerate facilitator link`.

### Task 7: Client state, timer and facilitator controls

**Files:** Modify `public/js/board-state.js`, `public/js/canvas/board-canvas.js`, `public/js/board-shell.js`, `public/js/board-view.js`, `public/js/model/editor.js`, `public/js/canvas/editor-overlay.js`, `public/board.html`, `public/css/board.css`; Modify `public/js/session.js`; Create `public/js/model/links.js`, `public/js/model/timer.js`, `public/js/panels/timer.js`, `public/js/panels/facilitator.js`, `public/js/panels/confirm.js`; Test `tests/board-state.test.js`, new `tests/timer-view.test.js`, `tests/editor.test.js`, new `tests/e2e/board-facilitator.spec.js`.

**Interfaces:**
- `board-state.js`: `initialState` keeps `board` (with `clockOffset = serverNow − Date.now()` at receipt); handlers `board`, `items_moved` (puts each item), `item_updated` (as `putItem`); `isFacilitator(state) -> boolean`.
- `board-canvas.js` exports `sendBoard(msg)` (adds a fresh ref, returns it) and `onBoardState(fn)`; each `fn(state, msg)` runs after every applied event and after each welcome.
- `model/timer.js`: `remainingMs(timer, now, offset)`, `formatClock(ms) -> 'MM:SS'`, `timerPhase(timer, now, offset) -> 'idle'|'running'|'paused'|'done'`, `shouldChime(prevPhase, nextPhase) -> boolean` (only `running → done`).
- `panels/confirm.js`: `confirmDialog({ title, body, confirmLabel }) -> Promise<boolean>` on a `<dialog>`.
- Editor: refusal `forbidden` reopens with "You can no longer edit this note; copy your text" and Save disabled (like `gone`); the overlay applies the same when a `team` update makes its item no longer editable.
- `session.js`: `readAndStripFragment` accepts `#f=<secret>` with no `t`; `facilitatorLink` omits `t` when there is no verified team secret. `retro.facil.<id>` becomes `{ facilitatorSecret, facilitatorGen, teamSecret, teamGen, expiresAt }` (gens `null` = unverified). After each welcome with the facilitator role, the shell sends `check_links` (with a ref) for every stored secret whose gen is `null`, remembering per ref the exact secrets sent. A `links_checked` reply is matched by its ref and applied per secret only if the stored secret still equals the one sent: `true` stores `linkGen` from the reply as that secret's gen only while it still equals the latest `board.linkGen` seen, `false` drops it. A secret with a `null` gen is an unverified candidate: it is never dropped for a generation mismatch, only by a failed check.
- Shell: a `secrets` event merges into the stored `retro.facil.<id>` with its `linkGen`; a `secrets` event assigns a gen only to the secrets it carries; a `board` whose `linkGen` differs from a stored secret's **known** (non-null) gen drops that secret (its button hides; Share/Regenerate remain); losing the role clears only `retro.facil.<id>`; `error`/`role_revoked` clears `retro.facil.<id>` and reconnects with the token alone, with a toast "Another facilitator regenerated the facilitator link"; `error`/`removed` forgets the board and shows "You were removed from this board" / "The facilitator removed you. Your notes stay on the board."

Banner (per the spec sketch): `⏱ 05:00` for everyone; facilitators also get ▶/⏸, ↺, +1, the time as a button that opens a `MM:SS` input, **Tidy** / **Undo tidy**, **Invite** (unlocked) or **Share new link** (locked), and a **⋯** menu with Lock board, Copy facilitator link, Regenerate facilitator link. Team rows get **Remove** for facilitators (not on themselves). Lock, Regenerate and Remove go through `confirmDialog`. A 🔔/🔕 mute toggle stored in `retro.mute`. The chime is `public/sounds/timer-complete.wav`.

- [ ] **Step 1:** Unit tests: `remainingMs` with a +90 s clock offset matches the server's view; `formatClock(61_000) === '01:01'`, `formatClock(-5) === '00:00'`; `shouldChime('running','done')` only; a welcome whose timer already ended gives phase `done` and no chime; `board` and `items_moved` handlers; editor `forbidden`. E2E: a member sees the clock but no timer controls, Tidy or Remove; the facilitator starts the timer and a second browser shows the same time ±1 s; Lock, then the old team link shows "This board is locked"; Share copies a link that admits a newcomer; Remove closes the other browser onto the removed screen; Regenerate drops the second facilitator's browser back in as a member without its facilitator controls; never a dead link: (a) a facilitator browser closed during Lock + Share reopens with Invite hidden and Share new link shown; (b) the old facilitator link opened in a fresh browser after Lock + Share admits the facilitator, and Invite stays hidden while Copy facilitator link yields `#f=…` only and admits a third browser as facilitator; (c) facilitators A, B and C, with C's browser closed while A removes B: C reopens as facilitator with Copy facilitator link hidden and Regenerate available. Unit (pure `model/links.js`: `applyChecked(facil, sent, reply)`, `applySecrets(facil, event)`, `dropStale(facil, linkGen)`): `readAndStripFragment('#f=<43 chars>')` is not malformed; a legacy facil with `null` gens survives `dropStale` and triggers `check_links`; a reply whose sent secret no longer matches storage (another tab replaced it) changes nothing; a `true` reply whose `linkGen` is older than the latest `board.linkGen` the client has seen changes nothing (the secret stays a candidate and is checked again); a `secrets` event with only `facilitatorSecret` leaves the team secret's gen untouched; a known stale gen is dropped.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npm run verify` and `npm run test:e2e` → green.
- [ ] **Step 5:** Commit `feat: timer, facilitator controls and role changes in the client`.

### Task 8: Tidy animation

**Files:** Modify `public/js/canvas/notes.js`, `public/js/canvas/board-canvas.js`, `public/js/canvas/editor-overlay.js`; Test `tests/e2e/board-facilitator.spec.js`.

**Interfaces:** `NoteLayer.flyAll(targets, { staggerMs: 25 })` animates each note to its target (350 ms ease-out, cumulative delay), and calls `onSettled(id)` as each lands; the overlay re-locates on `onSettled` of its item. `items_moved` renders through `flyAll`, not the per-item settle.

- [ ] **Step 1:** E2E: after Tidy, `retroBoard.geometry('#1')` equals its slot once settled; with the editor open on `#2`, after Tidy `overlayDelta()` is under 1 px on every axis; with `reducedMotion: 'reduce'` the geometry is at the slot on the next frame.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npm run test:e2e` and `npm run verify` → green.
- [ ] **Step 5:** Commit `feat: staggered tidy flight`.

### Task 9: Actions on the canvas

**Files:** Create `public/js/model/drop.js`, `public/js/model/actions.js`, `public/js/canvas/owner-editor.js`; Modify `public/js/canvas/notes.js`, `public/js/canvas/interaction.js`, `public/js/canvas/note-menu.js`, `public/js/canvas/tool.js`, `public/js/canvas/board-canvas.js`, `public/js/model/view.js`; Test new `tests/drop.test.js`, new `tests/actions-view.test.js`, `tests/view.test.js`, new `tests/e2e/board-actions.spec.js`.

**Interfaces:**
- `dropOutcome(state, itemId, geometry) -> { kind: 'move' } | { kind: 'link', actionId } | { kind: 'to_actions' }`: for a note whose centre lies inside a live action's rect → `link`; else a note whose persisted column is not `actions` and whose new column is → `to_actions`; else `move`. Actions always `move`.
- `linkLines(state, action) -> [{ noteId, text }]`: `↳ from #14 "first 40 chars…"`, or `↳ from #14 (deleted)` when the note is not live; at most 2 lines, then `+N more`. `ownerLine(action)` → `Owner: Alex` or `null`.
- `linkedActions(state, noteIds) -> actionIds` — board-canvas adds these to the ids repainted when a note's text or liveness changes.
- `revealRect(view, rect, size, boardHeight) -> view` in `model/view.js`: the smallest pan that brings `rect` fully into view with a 40-unit margin, zoom unchanged.
- Interaction: on finish, a `link` or `to_actions` outcome ends the gesture as a cancel (the note settles back) and sends `link` or `create_action`; while dragging, the action under the note's centre gets a ring.
- Note menu: notes get **Create action** (anyone); actions get **Edit**, **Owner**, **Delete** (author/facilitator). Owner opens `owner-editor.js`: an input over the action with a `<datalist>` of Team names; Enter saves `set_owner`, Esc cancels. Clicking a link line pans with `revealRect` and flashes the source; an `×` beside each line on actions this person may change sends `unlink`.
- The Note tool placed with its centre in the Actions column creates `kind: 'action'`. Our own `create_action` reveals and opens the editor on the new action, as our own `create` does.

- [ ] **Step 1:** Unit tests: `dropOutcome` for a note dropped inside an action in the Keep column → `link`; a note moved from Keep into empty Actions space → `to_actions`; a note already in Actions moved within it → `move`; an action dropped on another action → `move`; `linkLines` with a 60-char note, a deleted note and three links; `revealRect` for a rect below the viewport. E2E: drag `#1` into Actions → `#1` returns to its place and `A1` appears with `↳ from #1`; drop `#2` onto `A1` → two link lines; Create action on `#3` opens the editor on `A2`; set owner "Alex" shows `Owner: Alex` in a second browser; deleting `#1` turns its line into `#1 (deleted)`; clicking a link line brings the source into view.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npm run verify` and `npm run test:e2e` → green.
- [ ] **Step 5:** Commit `feat: actions on the canvas — drag in, drop on, links and owners`.

### Task 10: Whole-retro acceptance and stage close

**Files:** Create `tests/e2e/board-retro.spec.js`; Modify `public/js/panels/activity.js`, `HANDOVER.md`; Test `tests/activity-view.test.js`.

- [ ] **Step 1:** `describe()` phrases for every new activity kind (`tidied the board`, `started the timer`, `removed Alex`, `locked the board`, `issued a new team link`, `added A3 from #14`, …), unit-tested.
- [ ] **Step 2:** `board-retro.spec.js`, chromium and the emulated `ipad` project: facilitator creates a board, two members join by link, each adds notes in three columns, the facilitator runs a 10-second timer to `00:00`, tidies, a member drags a note into Actions and sets an owner, the facilitator locks, removes one member and shares a fresh link that admits a third. Every browser ends with the same items, links and owners.
- [ ] **Step 3:** `npm run verify` and `npm run test:e2e` → green; perf spec still ≥ 55 fps.
- [ ] **Step 4:** Rewrite `HANDOVER.md` to the Stage 4 close (pruned, not appended): current position, Stage 5 carry-forwards (offline facilitators after a removal-regeneration hold the role but no link: their stored secrets are stale), logged items. Commit `docs: stage 4 handover`.
- [ ] **Step 5:** Whole-branch review and TagTeam stage review ("Code review and security audit: Stage 4 Facilitator") in parallel; one fix wave; PR.

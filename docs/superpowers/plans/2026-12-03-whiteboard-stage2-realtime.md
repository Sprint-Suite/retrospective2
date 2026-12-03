# Whiteboard Stage 2 — Realtime Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two browsers on one board create, move, resize, edit, delete and restore notes and actions through the server-authoritative ws protocol, with holds, edit leases, an activity log and every resource limit, shown in a minimal HTML debug view.

**Architecture:** better-sqlite3 is synchronous and Node is single-threaded, so the "serialized per-board mutation queue" is a synchronous transaction per message: `mutate()` runs the change and bumps `boards.revision` atomically, and no `await` may occur inside a handler. Holds and edit leases are in-memory leases owned by a **socket** (not a participant). Expiry has one path: `expireLeases()` runs at the start of every session-message dispatch and on a 1 s timer, broadcasting each lapse before any new `acquire`, so every lease transition has its event and, being sent synchronously from one process, events reach each socket in order. Routes get `(ctx, conn, msg)`; every route re-reads the item scoped to `conn.session.boardId`. Tidy and its undo invalidation (Stage 4) will hook into `hold` acquisition; nothing for them is built here.

**Tech Stack:** as Stage 1 — Node 20, express 4, ws 8, better-sqlite3 12, zod 4, pino; node:test + c8; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` · **Roadmap:** `docs/superpowers/plans/2026-12-03-whiteboard-roadmap.md` · **Stage 1 plan:** `docs/superpowers/plans/2026-12-03-whiteboard-stage1-foundation.md` (its Global Constraints still apply).

## Global Constraints

- Thresholds (`/var/www/CodingStandards/core/THRESHOLDS.md`): functions ≤30 lines, cyclomatic ≤10, cognitive ≤15, ≤4 parameters, files ≤400 lines, duplication <3%, coverage ≥80%. Deviations by ADR in `docs/adr/`, never inline disables. Gate: `npm run verify`.
- Board geometry (from the spike): width **1600**, four columns of **400** in order `keep`, `stop`, `start`, `actions`; standard item **180×130**; item size `w` 90–540, `h` 65–390; `0 ≤ x ≤ 1600 − w`, `0 ≤ y ≤ 24000 − h`; numbers finite. A column is the one containing the item's centre.
- Caps: **300 live items** (notes + actions; create and restore refused at the cap), **500 chars** text, **500 soft-deleted items** (beyond that the oldest are purged permanently and one `purged` activity row says how many; deletes are never refused), **2000 activity rows** per board (oldest pruned), **30 `drag` messages/s per socket** (excess silently dropped by a drag-only limiter whose `close` verdict is also treated as drop), 16 KB per message (Stage 1). The general per-socket limit rises from 50 to **80 messages/s** (`LIMITS.messagesPerSecond`) and counts every message including drags, so a client sending 30 drags/s plus ordinary traffic never reaches it. Policy: excess drags *within* 80/s are dropped silently and never cost a `release`; a client above 80/s total is abusive, its excess (any type) is dropped and two consecutive such seconds close the socket.
- Hold lease **10 s**, renewed by every accepted `drag`. Edit lease **30 s**, renewed by `edit_renew`. Both released on socket close, on item delete, and on expiry; never persisted.
- Permissions: anyone may hold/drag/move/resize; only the author or a facilitator may edit text, delete or restore. Role is read through `session.isFacilitator` (database) on every check.
- Text is visible to others only after save; `item.text` stays `''` until the author's first save.
- `version` counts text changes, deletes and restores; geometry never bumps it.
- Logs: never note text, names, secrets. Activity rows never hold note text.
- Non-fatal refusals are `{ type: 'refused', code, ref?, itemId?, current? }` and keep the socket; `current` is `{ version, text }` and appears only on `stale`. A message that fails its schema stays fatal (`error`/`bad_message`, as Stage 1).
- `ref` (optional, client-chosen, ≤16 chars of `[A-Za-z0-9_-]`) on any mutation is echoed **only to the sending socket**, on its refusal or on the broadcast event it caused.

## Review Focus

1. **Two people grab the same note at once** — the second `hold` is refused `held`; only the first holder's `drag`/`release` are accepted. (Task 5.)
2. **The dragger's tab closes mid-drag** — the hold is released and broadcast; the note stays at its last *persisted* position, not its last `drag`. (Task 5.)
3. **Same person, two tabs** — tab A's hold is not usable from tab B, and closing tab B does not release tab A's hold or edit lease. (Task 5, Task 6.)
4. **A note is deleted while someone drags or edits it** — hold and lease end and are broadcast; the dragger's `release` and the editor's `edit_save` are refused `gone`. (Task 6.)
5. **A save lands after someone else's** — `edit_save` with an old `version` is refused `stale` with the current `version` and text, and changes nothing. (Task 6.)

---

### Task 1: Stage 1 carry-forwards

**Files:** Modify `lib/app.js`, `server.js`, `lib/ws/server.js`, `lib/ws/teardown.js`, `lib/config.js`; Test `tests/security-headers.test.js`, `tests/app.test.js`, `tests/ws-teardown.test.js`, `tests/ws-hello.test.js`.

**Interfaces:** Produces `createApp({ logger, db, config, … })` whose CSP `connect-src` is `'self' <wsOrigin>`, where `wsOrigin(publicOrigin)` (exported from `lib/config.js`) maps `https://h` → `wss://h` and `http://h` → `ws://h`.

- [ ] **Step 1:** Tests: CSP for `publicOrigin: 'https://sprintretro.uk'` contains `connect-src 'self' wss://sprintretro.uk` and neither `wss:` nor `ws:` alone; `wsOrigin('http://localhost:3001') === 'ws://localhost:3001'`; a route that throws `new Error('SECRET-TEXT')` logs `code: 'internal'` with a `stack` field that contains frames but not `SECRET-TEXT`, also for `new Error('line1\nSECRET-TEXT\nline3')` and the frame-shaped `new Error('x\n    at SECRET-TEXT')`; an error whose `stack` was overwritten logs no `stack`; `failSocket`'s fallback timer is unref'd (`timer.hasRef() === false`, expose via a returned handle or spy `setTimeout`).
- [ ] **Step 2:** Run `node --test tests/` → new tests FAIL.
- [ ] **Step 3:** Implement: `createApp` builds CSP from `config.publicOrigin`; `server.listen(config.port, '127.0.0.1', …)`; `internalError` logs `{ code: 'internal', err: err?.name, stack: frames }` where `frames` is `err.stack` with the exact prefix `` `${err.name}: ${err.message}` `` removed; when the stack does not start with that prefix, `stack` is omitted (frames come from code, the message never does); `new WebSocketServer({ …, closeTimeout: LIMITS.terminateFallbackMs })`; `failSocket` fallback `.unref()`.
- [ ] **Step 4:** `npm run verify` → green.
- [ ] **Step 5:** Commit `fix: narrow CSP, bind loopback, log stacks, bound close timeout`.

### Task 2: Schema, geometry and item store

**Files:** Modify `lib/db.js` (append migration 2); Create `lib/geometry.js`, `lib/items.js`; Test `tests/db.test.js`, `tests/items.test.js`.

Migration 2 (append to `MIGRATIONS`, never edit migration 1):
```sql
ALTER TABLE boards ADD COLUMN next_note_no INTEGER NOT NULL DEFAULT 1;
ALTER TABLE boards ADD COLUMN next_action_no INTEGER NOT NULL DEFAULT 1;
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('note','action')),
  number INTEGER NOT NULL,
  author_id TEXT NOT NULL REFERENCES participants(id),
  text TEXT NOT NULL DEFAULT '',
  x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (board_id, kind, number)
);
CREATE INDEX items_board ON items(board_id, deleted_at);
```

**Interfaces:**
- `lib/geometry.js` produces `GEOMETRY = { boardWidth: 1600, maxHeight: 24000, columnWidth: 400, columns: ['keep','stop','start','actions'], standard: { w: 180, h: 130 }, min: { w: 90, h: 65 }, max: { w: 540, h: 390 } }` and `columnOf({ x, w }) -> string`.
- `lib/items.js` produces (all scoped by `boardId`; item ids 22-char base64url like board ids):
  - `createItem(db, { boardId, kind, authorId, geometry, now }) -> item` — takes the next number from `next_note_no`/`next_action_no`, sets `boards.ever_had_item = 1`.
  - `getItem(db, boardId, itemId) -> item | null` (includes deleted).
  - `listLiveItems(db, boardId) -> item[]` ordered by `created_at, rowid`.
  - `countLive(db, boardId) -> number`.
  - `setGeometry(db, item, geometry)`, `setText(db, item, text)` (version+1), `softDelete(db, item, now)` (version+1), `restoreItem(db, item)` (version+1).
  - `purgeOldestDeleted(db, boardId, keep) -> number purged`.
  - `toClient(item) -> { id, kind, number, authorId, text, x, y, w, h, version, deleted }`.

- [ ] **Step 1:** Tests: migration from a v1 file keeps existing boards and reaches `user_version` 2; numbering is per kind (`note` 1,2; `action` 1) and survives purge (create 3, purge 2, next is 4); `createItem` sets `ever_had_item = 1`; `getItem` with another board's id → `null`; `columnOf({x:390,w:180})` → `'stop'` (centre 480); `purgeOldestDeleted(…, 500)` with 502 deleted removes the 2 oldest by `deleted_at`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: items table, numbering and geometry`.

### Task 3: Activity log store

**Files:** Modify `lib/db.js` (append **migration 3**, so each task commits a working schema); Create `lib/activity.js`; Test `tests/activity.test.js`.

```sql
CREATE TABLE activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  actor_id TEXT NOT NULL REFERENCES participants(id),
  kind TEXT NOT NULL,
  item_id TEXT,
  item_ref TEXT,
  detail TEXT
);
CREATE INDEX activity_board ON activity(board_id, id);
```

**Interfaces:**
- `ACTIVITY_KINDS = ['joined','created','edited','moved','resized','deleted','restored','purged']`.
- `logActivity(db, { boardId, actorId, kind, item?, detail?, now }) -> entry` — `item_ref` is `#<n>` for notes, `A<n>` for actions; `detail` is JSON (`moved`: `{ from, to }` columns; `purged`: `{ count }`); prunes to the newest 2000 rows for the board in the same call.
- `listActivity(db, boardId) -> entry[]` oldest first, each `{ id, at, kind, itemId, ref, detail, actor: { id, name, colour } }` (joined from `participants`, including removed ones).

- [ ] **Step 1:** Tests: refs `#3` / `A1`; 2001 inserts leave 2000 with the first gone; `listActivity` carries actor name and colour; an entry's JSON contains no `text` key for any kind.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: activity log store with 2000-row cap`.

### Task 4: Protocol plumbing — schemas, leases, mutate, routing

**Files:** Modify `schemas/ws.js`, `lib/ws/server.js`, `lib/ws/hello.js`, `lib/ws/limits.js`; Create `lib/ws/leases.js`, `lib/ws/broadcast.js`, `lib/ws/mutate.js`, `lib/ws/routes.js`; Test `tests/ws-schemas.test.js`, `tests/leases.test.js`, `tests/ws-hello.test.js`.

**Interfaces:**
- `schemas/ws.js` adds `sessionMessageSchema` (zod discriminated union on `type`, all `.strict()`, `itemId` = 22-char base64url, `ref` per Global Constraints, geometry refined against `GEOMETRY`):
  `create {kind, x, y, w, h}` · `hold {itemId}` · `drag {itemId, x, y, w, h}` · `release {itemId, x, y, w, h}` · `edit_start {itemId}` · `edit_renew {itemId}` · `edit_save {itemId, version, text≤500}` · `edit_end {itemId}` · `delete {itemId}` · `restore {itemId}`. Text is **not** trimmed (author's whitespace kept).
- `lib/ws/leases.js`: `class Leases { constructor(ttlMs); acquire(conn, itemId, now) -> boolean (false if another conn holds it; same conn renews); renew(conn, itemId, now) -> boolean; holder(itemId) -> conn|null; release(itemId) -> record|null; releaseConn(conn) -> record[]; expire(now) -> record[]; snapshot(boardId) -> [{ itemId, by }] }`. A record is `{ boardId, itemId, conn, by: participantId, until }`; `boardId` comes from `conn.session`. Methods never expire lazily — only `expire()` removes lapsed records.
- `lib/ws/broadcast.js`: `send(ws, msg)` (moved from server.js), `broadcast(ctx, boardId, msg, { except, ref, origin })` — sends `msg` to every board socket; the `origin` socket receives `{ ...msg, ref }` when `ref` is set.
- `lib/ws/mutate.js`: `mutate(ctx, boardId, fn) -> { rev, result }` — `db.transaction`: runs `fn()`, then `UPDATE boards SET revision = revision + 1`, returns the new revision. Throws if `fn` returns a Promise.
- `lib/ws/routes.js`: `createRoutes() -> { [type]: (ctx, conn, msg) => void }`, an empty map in this task that Tasks 5 and 6 register into (a schema-valid message with no route yet is refused `unsupported`); `refuse(conn, code, { ref, itemId, current })`.
- `lib/ws/server.js`: `onSessionMessage` parses with `sessionMessageSchema` (failure → `fail(bad_message)`), dispatches `routes[type](ctx, conn, parsed.data)`; `attachWs` default `routes = createRoutes()`; `ctx.holds = new Leases(10000)`, `ctx.edits = new Leases(30000)`; `expireLeases()` (run before every session dispatch, before building every `welcome`, on a 1 s unref'd interval, and returned as a step) calls `expire(now)` on both and broadcasts each record to its own board as `{ type: 'released', itemId, by }` / `{ type: 'edit_ended', itemId, by }`; `onClose` releases the socket's leases and broadcasts the same. `conn.dragRate = createMessageRate({ perSecond: LIMITS.dragsPerSecond })` with `LIMITS.dragsPerSecond = 30`; `LIMITS.messagesPerSecond` becomes 80.
- `welcome` gains `revision`, `items` (live, `toClient`), `activity` (`listActivity`), `holds` and `edits` (`snapshot(boardId)`), all read in one synchronous call so the snapshot matches `revision`; later events follow it in order. A first-time join creates the participant and logs `joined` in **one transaction** (`addParticipant` is wrapped with `logActivity` in `hello.js`; better-sqlite3 nests it as a savepoint) and broadcasts `{ type: 'activity', entry }` to the other sockets.

- [ ] **Step 1:** Tests: schema rejects `x: -1`, `x: 1500, w: 180`, `w: 89`, a 501-char `text`, an extra key and a 21-char `itemId`, and accepts a standard `create`; `Leases`: second conn refused, same conn renews, `expire` at `until` returns the id, `releaseConn` returns only that conn's items; `mutate` bumps `boards.revision` by exactly 1 and rolls back the change when `fn` throws; welcome carries `items: []`, `activity` with one `joined` entry for the new participant, `holds: []`, `edits: []`, `revision: 0`; a rejoin logs nothing; if `logActivity` throws during a first join, no participant row remains; `Leases.expire` followed at once by another conn's `acquire` returns the expired record and grants the new one; records from two boards never appear in each other's `snapshot`; a join after a hold's deadline, with the timer not run, gets `holds: []`.
- [ ] **Step 2–4:** FAIL → implement → PASS (existing Stage 1 ws tests must stay green; update the harness's `routes` injection to the new signature).
- [ ] **Step 5:** Commit `feat: session protocol plumbing — schemas, leases, mutate, routing`.

### Task 5: Item routes — create, hold, drag, release, delete, restore

**Files:** Create `lib/ws/itemRoutes.js`, `lib/ws/permissions.js`; Test `tests/ws-items.test.js`; extend `tests/helpers/wsHarness.js` with `joinBoard(env, board, { as: 'facilitator' | 'member', name })` returning a client after welcome.

**Interfaces:**
- `permissions.js`: `canChangeText(session, item) -> boolean` (author or `session.isFacilitator`).
- **Atomicity:** each route does its item write, any `logActivity` rows, the 2000-row prune and any purge inside **one** `mutate()`; leases change and events are broadcast only after it commits. Task 6 follows the same rule.
- Events (each carries `rev` when it followed a `mutate`):
  - `create` → refused `board_full` at 300 live → else `item_created { item, rev }` to all, and the creating socket gets an edit lease (broadcast `editing { itemId, by }`); logs `created`.
  - `hold` → refused `gone` (missing/deleted) or `held` → `held { itemId, by }` to all.
  - `drag` → dropped silently when over the drag rate or the sender does not hold it → `dragging { itemId, x, y, w, h }` to every **other** socket; renews the hold; nothing persisted.
  - `release` → refused `gone` / `not_held` → when geometry is unchanged, release the hold and broadcast `released` only (no `mutate`, no `rev`); otherwise `mutate` geometry, `item_moved { item, rev }` + `released { itemId }` to all; logs `moved { from, to }` when `columnOf` changed, `resized` when `w` or `h` changed, nothing for a same-column move.
  - `delete` → refused `gone` / `forbidden` → soft delete, release hold and edit lease on that item, `item_deleted { itemId, rev }` (+ `released`/`edit_ended` if they existed); logs `deleted`; if deleted count > 500, purge and log `purged { count }`.
  - `restore` → refused `gone` (missing or not deleted) / `forbidden` / `board_full` → `item_restored { item, rev }`; logs `restored`.
  - Every logged row is broadcast as `{ type: 'activity', entry }`.

- [ ] **Step 1:** Tests (two clients A, B on one board, plus a facilitator F where needed): Review Focus 1, 2, 3 (hold parts) and 4 (`release` after delete → `gone`); a table-driven test sends each type with an item id from a second board and expects, per type: `hold`/`release`/`delete`/`restore`/`edit_start`/`edit_save` → refused `gone`; `drag` → nothing delivered to any socket; `edit_renew` → `not_editing`; `edit_end` → nothing; and `edit_start`/`edit_save`/`delete`/`restore` from a non-author non-facilitator → `forbidden`; sustained 40 drags/s for 3 s followed by `release` is accepted and the socket stays open; restore at 300 live → `board_full`; with `logActivity` stubbed to throw, a `release` that changes column leaves the item's geometry and `boards.revision` unchanged and broadcasts nothing; 301st create → `board_full`; B (not author) `delete` → `forbidden`, F `delete` → ok; restore after delete returns same `number` and `version` +1; `drag` from a non-holder produces no `dragging` at A; 40 `drag`s in one second deliver ≤30 `dragging` and the socket stays open; a hold lapses after `clock.t += 10001` + `expireLeases()` → `released`; `ref` echoes to the origin socket only; an item id from another board → `gone`; a move from x=10 to x=410 logs `moved {from:'keep',to:'stop'}`, a move from 10 to 20 logs nothing.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: item create, hold, drag, release, delete and restore`.

### Task 6: Edit routes — leases and versioned saves

**Files:** Create `lib/ws/editRoutes.js`; Test `tests/ws-edit.test.js`.

**Interfaces:** Consumes `canChangeText`, `ctx.edits`, `mutate`, `logActivity`.
- `edit_start` → `gone` / `forbidden` / `being_edited` → `editing { itemId, by }`.
- `edit_renew` → `not_editing` if the socket has no live lease; no broadcast.
- `edit_save` → `gone` / `forbidden` / `being_edited` (another socket holds a live lease) → refused `stale` with `itemId` and `current: { version, text }` when `version` ≠ current → else `setText`, release lease, `item_edited { item, rev }` + `edit_ended`; logs `edited`. A save with a lapsed lease is accepted if no one else holds one.
- `edit_end` → releases the sender's lease, `edit_ended`; no-op otherwise.

- [ ] **Step 1:** Tests: author edit → saved text reaches B; B (non-author) `edit_start` → `forbidden`, F → ok; F and author race → second `edit_start` is `being_edited`; Review Focus 5 (the refusal carries `current.version` and `current.text`); a save carrying the pre-delete version after delete + restore → `stale`; Review Focus 3 for leases (tab B closes, tab A's lease still live); Review Focus 4 (`edit_save` after delete → `gone`); lease lapse after `clock.t += 30001` + `expireLeases()` → `edit_ended`, then the late save with the right version succeeds; creator receives `editing` for their own new item and others see `text: ''` until save.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: edit leases and versioned text saves`.

### Task 7: Client state reducer and minimal debug view

**Files:** Create `public/js/board-state.js`, `public/js/board-debug.js`; Modify `public/js/board-shell.js`, `public/board.html`, `public/css/board.css`; Test `tests/board-state.test.js` (loads the ESM module with `await import()`), `tests/e2e/board-items.spec.js`.

**Interfaces:**
- `board-state.js` (pure, no DOM): `initialState(welcome) -> state`; `applyEvent(state, msg) -> state` for every server event above (`item_created`, `item_moved`, `item_edited`, `item_deleted`, `item_restored`, `held`, `released`, `editing`, `edit_ended`, `dragging`, `activity`, `team`). Stage 3 renders from this same state.
- `applyEvent` keeps only the newest 2000 `activity` entries (matching the server cap), and clears `state.drags[itemId]` on `released`, `item_moved` and `item_deleted`, so a remote note always settles on persisted geometry.
- `board-debug.js`: renders `state.items` as absolutely positioned `div`s inside a box scaled to its width ÷ 1600 (text via `textContent`, border in the holder's colour, "X is writing…" when another socket edits an empty note). Dragging is acknowledgement-driven: pointer-down sends `hold` and moves nothing until `held` for this socket arrives (matched by `ref`); then throttled `drag` (≤20/s) and `release` on pointer-up. A gesture tracks its pending `hold`: if `held` arrives after pointer-up or `pointercancel`, the client at once sends `release` with the persisted geometry and moves nothing. On a `held`/`gone` refusal, or `released` for its own hold before pointer-up, it snaps the note back to persisted geometry. Buttons on the selected item: Edit (textarea → `edit_start` / `edit_save`; on `stale` the textarea keeps the draft and shows "This note changed; copy your text"), Delete; an Activity list where `deleted` entries show Restore. "Add note" and "Add action" each arm a click-to-place on the box. It is replaced in Stage 3; keep it under 200 lines and unpolished.

- [ ] **Step 1:** Unit tests for `applyEvent`: create → present with `text: ''`; delete → absent; restore → back; `dragging` changes only the display position (`state.drags`), not `item.x`; unknown type → state unchanged. Reducer: `dragging` then `released` leaves the item at its persisted `x`; 2001 `activity` events leave 2000 with the oldest gone. Debug view unit test (gesture logic exported as a pure function): `held` arriving after pointer-up, and after `pointercancel`, yields a `release` with persisted geometry and no `drag`. E2E (two browser contexts, test server as Stage 1 e2e): A adds a note and types "Hello", B sees "Hello"; B drags it into Stop Doing and A sees it move; A deletes it, B's Activity shows the delete, A restores it; A adds an action, it shows as `A1`, B sees its text after save; A's stale save keeps the draft and shows the conflict message.
- [ ] **Step 2–4:** FAIL → implement → PASS (`npm run test:e2e`).
- [ ] **Step 5:** `npm run verify` green; commit `feat: client board state and debug view`.

### Task 8: Stage close

- [ ] **Step 1:** `npm run verify` and `npm run test:e2e` green.
- [ ] **Step 2:** TagTeam stage-review debate "Code review and security audit: Stage 2" over the stage's commit range; every named defect fixed or rebutted.
- [ ] **Step 3:** Update `HANDOVER.md` (prune Stage 2 carry-forwards, add anything deferred), push, open the PR.

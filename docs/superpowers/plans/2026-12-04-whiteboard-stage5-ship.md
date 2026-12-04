# Whiteboard Stage 5 — Export, retention, ship Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A facilitator can export a board (CSV, activity CSV, JSON, Copy for Confluence) and delete it on demand; the privacy page, daily counters and deploy files are finished; and the app replaces the old card app on sprintretro.uk.

**Architecture:** Export and Delete now run over the authenticated WebSocket, not HTTP (David's ruling, 2026-12-04, replacing the spec's HMAC HTTP tokens). An `export` message is answered with the file's body in an `export` reply to the requesting socket alone; a `delete_board` message deletes the board in one transaction and closes every socket on it with `deleted`. Both are facilitator-only through `requireFacilitator`, which reads the role from the database, so Remove and Regenerate revoke access with no token store. The unused token code and `RETRO_TOKEN_KEY` are removed. One server function, `buildExport`, is the single source for every format: the CSVs are rendered from it on the server, and Copy for Confluence renders its JSON in the browser.

**Tech Stack:** as Stage 4 — Node 20, express 4, ws 8, better-sqlite3 12, zod 4; node:test + c8; Playwright 1.64.1; Konva 10.12.0 (vendored). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` · **Roadmap:** `docs/superpowers/plans/2026-12-03-whiteboard-roadmap.md` · Stage 1–4 plans (their Global Constraints still apply) · carry-forwards in `HANDOVER.md`.

**Branch:** `feat/whiteboard-stage5` from `main` at `e4df8ac`.

## Global Constraints

- Thresholds as Stages 1–4. Deviations by ADR in `docs/adr/`, never inline disables. Gate: `npm run verify`, plus `npm run test:e2e`.
- **Transport (ruling):** no new HTTP endpoint for export or delete. `export` and `delete_board` are session messages; every other HTTP route is unchanged except the new static `/privacy` page.
- **Export content:** live items only (no soft-deleted item anywhere, its text included); no secrets, hashes, tokens, participant ids or item ids. Links come from `linksByAction` and carry only `{ ref, deleted }`; a live note's text appears once, in its own item, and Confluence looks it up by ref (`#14 "first 40 characters…"`); a link whose note is not live (deleted or purged) renders `#14 (deleted)` with no text. Owner is free text, exported as typed. Times are ISO 8601 UTC.
- **CSV items:** header `Type,#,Column,Text,Author,Owner,Linked notes,Created`; Type `Note`/`Action`; `#` is `#3`/`A2`; Column `Keep Doing|Stop Doing|Start Doing|Actions` from `columnOf`; Linked notes joined with `; `. Rows in creation order. **Activity CSV:** `Time,Person,Event,Item,Detail`, Detail as `key: value` pairs joined `; `. Both files start with a UTF-8 BOM, use CRLF, and quote a cell only when it holds `"`, `,`, CR or LF (doubling `"`).
- **Formula neutralisation** (applied to the raw value, before CSV quoting) on every user-controlled cell (Text, Author, Owner, Person, Detail, board name): if the value, or the value after stripping leading whitespace and control characters (`\u0000– `), starts with `= + - @ \t \r`, prefix `'`.
- **JSON:** `{ board: { name, createdAt, expiresAt, exportedAt }, team: [{ name, colour, facilitator }], items: [{ kind, ref, column, text, author, owner, links: [{ ref, deleted }], createdAt }], activity: [{ at, person, event, item, detail }] }`. `team` is current (not removed) participants; `author`/`person` names include removed people.
- **Filename:** `<slug>-<YYYY-MM-DD>` + `.csv`, `-activity.csv` or `.json`; slug is the board name lower-cased, runs of non `[a-z0-9]` to `-`, trimmed of `-`, cut to 40, `retro` if empty.
- **Export limits:** the reply frame is serialised once; over `EXPORT_MAX_BYTES` = **3 MB** it is refused `too_large`; if `ws.bufferedAmount` + frame bytes > `LIMITS.maxBufferedBytes` it is refused `busy` rather than queued. One export per socket per **3 s** and per board per **1 s** (refused `too_soon`). `LIMITS.maxBufferedBytes` rises to **4 MB**. The largest constructible board must frame under **2 MB** (test), leaving the cap 50% headroom.
- **Delete now:** `confirmName.trim()` must equal the stored board name exactly (refused `name_mismatch`). The board row is deleted (cascade removes items, links, participants, activity) in one transaction; then `releaseBoardLeases(ctx, boardId)` ends every hold and edit lease on the board at once; then every socket on the board gets `error`/`deleted` (queued behind its pending output) and close 1000, terminated within `terminateFallbackMs` regardless. An export already sent cannot be recalled (only a facilitator could have asked for it). A socket that loses the `deleted` frame reconnects and is refused `invalid`, whose screen says "This link isn't valid, or the board has been deleted."; `secure_delete` is already on. The client forgets the board and shows "This board has been deleted".
- **Counters:** `notes_created` (kind `note` only) on create, `exports` on each export served, alongside the existing `boards_created`; day is the UTC date. Never names, addresses or ids.
- **Privacy and contact:** `/privacy` page and popup ported from Scrum Poker; contact `david@sprintsuite.uk`. Logs never contain note text, names or secrets (unchanged rule; export bodies are never logged).
- **Env values stay plain** (no quotes, `$` or spaces): systemd `EnvironmentFile` and bash parse them differently. Maintenance commands get `WHITEBOARD_DB_PATH` on their own command line instead of sourcing `.env`.
- All user text reaches the DOM through `textContent`, except the Confluence HTML, which is built only from `escapeHtml`-ed values.

## Review Focus

1. **A note text starting with a formula after invisible characters** (`"\u0007=HYPERLINK(...)"`, `" \t@SUM"`, `"-1+1"`) — every one is neutralised in both CSVs; a plain `"Keep - it"` is not touched. (Task 1.)
2. **An action linked to a note that was later deleted, then purged** — CSV, JSON and Confluence all show `#14 (deleted)` and no text of the deleted note. (Tasks 1, 4.)
3. **A removed or demoted facilitator still has the Export menu open** — the export is refused `forbidden`. After a delete, any message on the board's sockets finds no board and closes; an export sent before the delete is not recalled. (Tasks 2, 4.)
4. **Delete races another facilitator's edit or drag** — the delete commits, leases are released in the handler before any close, every socket including the editor's gets `deleted`, and one whose `deleted` frame is lost reconnects to the `invalid` screen. (Task 2.)
5. **The clipboard refuses the write** (Firefox without permission, Safari outside the gesture) — the fallback dialog shows the rendered tables for manual copy; if that also cannot be shown, a toast says plain text will not paste as a table. (Task 4.)

---

### Task 1: Export model and CSV rendering

**Files:**
- Create: `lib/exportData.js`, `lib/csv.js`
- Test: `tests/export-data.test.js`, `tests/csv.test.js`, `tests/fixtures/malicious-strings.js`

**Interfaces:**
- Consumes: `listLiveItems`, `listDeletedItems` (`lib/items.js`), `linksByAction` (`lib/links.js`), `listActivity` (`lib/activity.js`), `columnOf` (`lib/geometry.js`), `getBoard` (`lib/boards.js`).
- Produces: `buildExport(db, boardId, now) -> ExportJson` (shape in Global Constraints); `neutralise(value: string) -> string`; `toCsv(rows: string[][]) -> string` (BOM + CRLF); `itemsCsv(exp) -> string`; `activityCsv(exp) -> string`; `exportFilename(boardName, now, format) -> string` with `format` one of `'csv' | 'activity_csv' | 'json'`.

- [ ] **Step 1: Write the failing tests.** `csv.test.js`: each fixture string (`=1+1`, `+1`, `-1`, `@SUM(A1)`, `\t=1`, `\r=1`, `" =1"`, `"\u0007=HYPERLINK(\"x\")"`, `"\u0000@x"`) neutralises to `'` + the original; `"Keep - it"`, `"1-2"`, `""` are unchanged; `toCsv([['a,b','say "hi"','x\ny']])` equals `'﻿"a,b","say ""hi""","x\ny"\r\n'`. `export-data.test.js`: a board with notes `#1` (live), `#2` (deleted), `#3` (purged via `purgeOldestDeleted`), action `A1` linked to all three and owner `"=cmd"` gives JSON items `[#1, A1]` only, `A1.links` = `[{ref:'#1',deleted:false},{ref:'#2',deleted:true},{ref:'#3',deleted:true}]`; the deleted note's text appears in none of `itemsCsv`, `activityCsv` or the serialised JSON; an activity `removed` detail name `"=evil"` and a person named `"@x"` are neutralised in `activityCsv`, and a neutralised value containing `,` is quoted after the `'` is added; the serialised JSON contains nor any `team_hash`/`facilitator_hash`/`token_hash` value, nor any participant or item id; `itemsCsv` row for A1 has Owner `'=cmd` and Linked notes `#1; #2 (deleted); #3 (deleted)`; `exportFilename('Sprint 42 / Retro!', Date.UTC(2026,11,4), 'activity_csv')` is `sprint-42-retro-2026-12-04-activity.csv`, and `'!!!'` gives `retro-2026-12-04.json` for `json`.
- [ ] **Step 2: Run** `node --test tests/csv.test.js tests/export-data.test.js` — FAIL (modules missing).
- [ ] **Step 3: Implement** `lib/csv.js` and `lib/exportData.js`. Deleted-ness of a link is "its `noteId` is not among the live items". Author/person names come from a join on `participants` without the `removed` filter.
- [ ] **Step 4: Run** the two test files — PASS; `npm run verify` green.
- [ ] **Step 5: Commit** `feat: export model and formula-safe CSV`.

### Task 2: `export` and `delete_board` routes, counters

**Files:**
- Create: `lib/ws/exportRoutes.js`
- Modify: `schemas/ws.js` (two messages), `lib/ws/routes.js`, `lib/ws/server.js` (`fail` closes 1000 for `deleted` as for `expired`), `lib/ws/limits.js` (`maxBufferedBytes: 4 * 1024 * 1024`), `lib/boards.js` (`deleteBoard`), `lib/ws/itemRoutes.js` (count `notes_created`)
- Test: `tests/ws-export.test.js`, `tests/ws-delete.test.js`, `tests/ws-schemas.test.js`

**Interfaces:**
- Consumes: Task 1 exports; `requireFacilitator`, `refuse`, `send`; `ctx.presence.boardSockets`; `failSocket`.
- Produces: `releaseBoardLeases(ctx, boardId)` in `lib/ws/leases.js`; `EXPORT_MAX_BYTES` in `lib/ws/limits.js`; messages `{ type: 'export', ref, format: 'csv'|'activity_csv'|'json' }` → reply `{ type: 'export', ref, format, filename, mime, body }` (mime `text/csv;charset=utf-8` or `application/json`); `{ type: 'delete_board', ref, confirmName: string(1..60) }` → no reply, all board sockets get `{ type: 'error', code: 'deleted' }`. Refusals `forbidden`, `too_soon`, `busy`, `too_large`, `name_mismatch`. `deleteBoard(db, boardId) -> boolean`.

- [ ] **Step 1: Write the failing tests** with the existing ws test harness: a facilitator gets an `export` reply for each format whose `body` equals `itemsCsv`/`activityCsv`/`JSON.stringify(buildExport(...))` and whose `filename` matches `exportFilename`; a member is refused `forbidden`; a facilitator demoted by another's Regenerate, rejoining on their participant token, is refused `forbidden`; a second export within 3 s is refused `too_soon`, and allowed after advancing `ctx.now` 3 s; `exports` counter for today is 1 per served export and unchanged on refusal; creating a note bumps `notes_created`, creating an action does not. Delete: wrong name (`"Retro "` vs `"Retro"` passes after trim; `"retro"` refused `name_mismatch`); member refused `forbidden`; on success every socket on the board (two members, one holding an edit lease, one mid-drag) receives `error`/`deleted` and closes with 1000, the `boards`, `items`, `links`, `participants` and `activity` rows for the board are gone, another board's rows remain, `ctx.holds`/`ctx.edits` hold nothing for the deleted items, and a new hello with the old team secret is refused `invalid`. Worst case, built through the real create/link/activity functions: 100 participants with 30-character names of escaping characters, 300 live items of 500 `\u0001` characters, actions with 20 links each, 2000 activity rows with maximum-length details; the complete serialised `export` reply (JSON format) is under 2 MB in bytes. A reply forced over `EXPORT_MAX_BYTES` (lowered in the test) is refused `too_large`; one sent while `bufferedAmount` is near the ceiling is refused `busy`; a second export on the same board from another facilitator within 1 s is refused `too_soon`. Slow consumers: 30 non-reading sockets on one board are each terminated once over 4 MB buffered while a reading socket keeps receiving. Delete: `ctx.holds`/`ctx.edits` are empty for the board immediately after the handler returns, before any close event; a peer that never reads is terminated within `terminateFallbackMs`.
- [ ] **Step 2: Run** `node --test tests/ws-export.test.js tests/ws-delete.test.js` — FAIL.
- [ ] **Step 3: Implement.** The 3 s throttle is `conn.lastExportAt`, set only when an export is served. `delete_board` reads the board, checks the name, then `deleteBoard` in a transaction, then fails every board socket with `deleted`; it does not go through `mutate` (there is no revision to bump on a deleted board). Log `{ code: 'board_deleted' }` at info, never the name.
- [ ] **Step 4: Run** the tests — PASS; `npm run verify` green.
- [ ] **Step 5: Commit** `feat: export and delete board over the session`.

### Task 3: Ops — maintenance, token removal

**Files:**
- Modify: `lib/db.js` (`openDb(file, { busyTimeoutMs, requireCheckpoint = true })`), `scripts/db-maintenance.js` (opens with `requireCheckpoint: false`; new `counters` command), `lib/secrets.js` (drop `signToken`/`verifyToken`), `lib/config.js` (drop `tokenKey`/`RETRO_TOKEN_KEY`), `.env.example`, `playwright.config.js`, `README.md`
- Test: `tests/db.test.js`, `tests/db-maintenance.test.js`, `tests/secrets.test.js`, `tests/create-board.test.js`

**Interfaces:**
- Produces: `node scripts/db-maintenance.js counters` prints one line per day for the last 30 days, newest first: `2026-12-04 boards_created=3 notes_created=41 exports=2` (missing names print 0).

- [ ] **Step 1: Write the failing tests:** with a second connection holding an open read transaction on a WAL file that has unflushed frames, `openDb(file, { requireCheckpoint: false })` opens and `main(['sweep'], env)` returns 0, while `openDb(file)` still throws `CheckpointIncompleteError`; `counters` prints the line format above for seeded rows; `readConfig` succeeds with no `RETRO_TOKEN_KEY`. Delete the token tests and the `RETRO_TOKEN_KEY` config tests.
- [ ] **Step 2: Run** the four test files — FAIL.
- [ ] **Step 3: Implement.** Remove every `RETRO_TOKEN_KEY` mention outside `docs/debates` and `docs/superpowers`.
- [ ] **Step 4: Run** — PASS; `npm run verify` green.
- [ ] **Step 5: Commit** `chore: maintenance tolerates a busy checkpoint; drop unused HTTP tokens`.

### Task 4: Export menu and Copy for Confluence

**Files:**
- Create: `public/js/panels/export.js`, `public/js/model/confluence.js`
- Modify: `public/board.html` (Export button + menu in `#facilitator-actions`), `public/js/board-shell.js` (wire panel, route `export` replies), `public/css/facilitator.css`
- Test: `tests/confluence.test.js`, `tests/e2e/export.spec.js`

**Interfaces:**
- Consumes: Task 2 messages; `showToast`, `el` (`public/js/ui.js`).
- Produces: `escapeHtml(s) -> string`; `confluenceHtml(exp: ExportJson) -> string`; `wireExport({ send, onBoardState })`.

- [ ] **Step 1: Write the failing tests.** `confluence.test.js`: output has an `<h1>` with the board name and the export date, an attendees list, one `<table>` per column (Keep Doing, Stop Doing, Start Doing) with `#`, Text, Author, and an actions table with `A#`, Text, Owner, Source notes; with every user field set to `<img src=x onerror=alert(1)>` and `"&'`, the output contains no `<img` and every value appears escaped (`&lt;img`, `&amp;`, `&quot;`, `&#39;`); a live link shows `#1 "` + the first 40 characters of #1's text (looked up by ref in `exp.items`) + `…"`, and a deleted link shows `#14 (deleted)`. `export.spec.js`: the facilitator sees Export; a member does not; Download CSV saves a file named `<slug>-<date>.csv` whose first row is the header; Copy for Confluence with clipboard permission granted puts `text/html` containing `<table` on the clipboard; with `navigator.clipboard.write` stubbed to reject, the fallback dialog opens with a table inside a `contenteditable` region.
- [ ] **Step 2: Run** `node --test tests/confluence.test.js` and `npx playwright test tests/e2e/export.spec.js` — FAIL.
- [ ] **Step 3: Implement.** Menu items: Download CSV, Download activity CSV, Download JSON, Copy for Confluence. Downloads go through a `Blob` and a temporary `<a download>`. Copy for Confluence calls `navigator.clipboard.write([new ClipboardItem({ 'text/html': promise, 'text/plain': promise })])` **inside the click**, with promises that resolve once the `json` export reply arrives, so the clipboard write keeps the user gesture; on rejection it opens the fallback `<dialog>` (rendered HTML in a `contenteditable` region, "Select all and copy"); if the dialog cannot open, toast "Couldn't copy. Plain text won't paste into Confluence as a table." Refusals: `too_soon` → "Export again in a moment", `forbidden` → the Stage 4 copy.
- [ ] **Step 4: Run** — PASS; `npm run verify` and `npm run test:e2e` green.
- [ ] **Step 5: Commit** `feat: export menu and Copy for Confluence`.

### Task 5: Delete board

**Files:**
- Modify: `public/js/panels/confirm.js` (optional typed confirmation), `public/js/panels/facilitator.js` (⋯ menu "Delete board…"), `public/board.html`, `public/js/board-view.js` (`deleted` error copy), `public/js/board-shell.js` (`deleted` forgets the board, as `expired` does)
- Test: `tests/e2e/delete-board.spec.js`

**Interfaces:**
- Consumes: Task 2 `delete_board`.
- Produces: `confirmDialog({ title, body, confirmLabel, typeToConfirm?: string })` — when `typeToConfirm` is set, a labelled text input appears and the confirm button stays disabled until the trimmed input equals it.

- [ ] **Step 1: Write the failing e2e:** with `page.routeWebSocket` dropping the server's `error`/`deleted` frame to one member, that member's page ends on the `invalid` screen after the close. A facilitator opens ⋯ → Delete board…, the Delete button is disabled until the exact board name is typed; after confirming, both the facilitator's and a member's pages show "This board has been deleted" with "Everything on it is gone."; reloading the member's page shows the `invalid` screen, and the splash no longer lists the board.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/delete-board.spec.js` — FAIL.
- [ ] **Step 3: Implement.** Dialog copy: title `Delete "<name>"?` (name via `textContent`), body "Everything on this board is deleted now, for everyone. This can't be undone. Type the board name to confirm.", confirm label "Delete board". A `name_mismatch` refusal toasts "That isn't the board's name".
- [ ] **Step 4: Run** — PASS; full gates green.
- [ ] **Step 5: Commit** `feat: delete board now`.

### Task 6: Privacy page and contact

**Files:**
- Create: `public/privacy.html`, `public/js/privacy-modal.js` (ported from `/var/www/scrumpoker/public/`)
- Modify: `lib/app.js` (`GET /privacy` serves `privacy.html`), `public/index.html` and `public/board.html` (footer "Privacy" link + script), `scripts/theme-manifest.txt` only if it must list the new files
- Test: `tests/app.test.js`, `tests/e2e/privacy.spec.js`

- [ ] **Step 1: Write the failing tests:** `GET /privacy` returns 200 HTML containing `david@sprintsuite.uk`; the footer link on `/` opens the popup with the page's sections, and the board footer has the link too.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Write the page** from Scrum Poker's structure with this app's facts: run by David Jackson, contact `david@sprintsuite.uk`; board data (board name, names joined with, notes, actions, activity) stored on the server's disk only to run the board, deleted 14 days after creation (24 hours if nothing was ever added) or at once by Delete board, removed from the app within 15 minutes of expiry while the server runs or at next startup, and never in backups; IP addresses used in memory for the creation limit, passed to Cloudflare Turnstile, and in web server logs kept about two weeks; daily totals (boards, notes, exports) with nothing about who; no cookies of its own; browser local storage holds the participant token per board, and for facilitators the board's links, until the board expires; IONOS hosts, Cloudflare runs Turnstile; rights and the ICO. "Last updated" is the merge date.
- [ ] **Step 4: Run** — PASS; gates green.
- [ ] **Step 5: Commit** `feat: privacy page with contact address`.

### Task 7: Deploy files and cutover runbook

**Files:**
- Modify: `deploy/nginx/retrospective.conf` (`server_name sprintretro.uk www.sprintretro.uk`; TLS left to the box's certbot config), `deploy/systemd/retrospective.service`, `docs/deployment.md` (maintenance command without sourcing `.env`; plain env values; clone-URL placeholder replaced with the real remote; new "Cutover from the card app" section), `HANDOVER.md` (current position fixed: Stage 4 merged)

- [ ] **Step 1: Write the cutover section**, in order: (1) find every writer: `systemctl list-units 'retro*'`, the old DB path from the old unit, and `fuser`/`lsof` on the DB and its `-wal`/`-shm`; (2) stop and disable each writer, then verify nothing holds the files; (3) record the old commit hash and copy the old unit files into the backup directory; (4) take a consistent single-file snapshot with `sqlite3 <db> ".backup <file>"` (if `sqlite3` is absent, copy the main file with its `-wal` and `-shm` together, only after (2)), and run `PRAGMA integrity_check` on it; (5) the backup directory is `/var/backups/retrospective-cutover-<date>/`, root-owned, mode 700, files 600; note the removal date (cutover + 30 days); (6) pull `main`, `npm ci --omit=dev`; (7) write the new `.env` with fresh values generated into shell variables, never placeholders; (8) install the unit, `daemon-reload`, start, `curl -s -w '\n' http://127.0.0.1:3001/health`; (9) nginx config test and reload; (10) smoke test on `https://sprintretro.uk`: create, join from a second browser, note, export, delete. **Rollback** names its artefacts: check out the recorded old commit, restore the old unit files, restore the snapshot to the old DB path (remove any stale `-wal`/`-shm` there first), start the old units. **Removal after 30 days** deletes the whole backup directory and any copy made during cutover, and is recorded in `docs/session-log.md`; no claim of physical erasure is made.
- [ ] **Step 2: Run** `npm run verify` — green (docs and deploy files only).
- [ ] **Step 3: Commit** `docs: deploy files and cutover runbook`.

**After merge (controller with David, not a subagent):** run the cutover on `ssh ionos` one command at a time; schedule a reminder for the destruction date; fix the local dev units that crash-loop (disable `retro-ws.service`; point `retrospective.service` at `~/.config/retrospective/.env`), also one command at a time.

**Manual checks for the PR (David):** paste Copy for Confluence into a real Confluence Cloud page; download each export and open the CSV in Excel (BOM, neutralised cells shown with a leading apostrophe hidden).

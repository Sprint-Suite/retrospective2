# Handover — Retro Whiteboard rebuild

**Current position (2026-12-04):** The rebuild is live on sprintretro.uk. Stage 5 merged as PR #9, the click-away and timer-form fixes as PR #10, and the Apache deployment guide as PR #11. The cutover ran the same day, and David then had all the old app's data and the cutover backups deleted from the box (no rollback kept); `docs/deployment.md` records what was removed.

SEO basics followed as PR #15 and #16: favicon set, Open Graph share card (`public/og-image.png`), canonical tags, `sitemap.xml` (submitted to Search Console), and a "how it works / what is a retrospective" section on the landing page. The landing copy states export formats and expiry rules; keep it in step with `lib/ws/exportRoutes.js` and `lib/boards.js`.

**Next:** Run the PR #7/#8 manual-check rows. Decide whether the unmerged `feature/scrum-poker-handover` branch (Scrum Poker notes) moves to the Scrum Poker repo; `spike/konva-feasibility` is the other kept branch, all others were deleted. Old-app leftovers (dragula, the old Signal-based theme sync scripts, session log, Scrum Poker key-rotation note) are archived in `~/suite-archive/retrospective/old-app-2026-12-04/`. Optional: Apache compression and static caching (CSS is served uncompressed with `max-age=0`). Production is at `275b1dd` (any later `main` commits are docs only); static-file changes deploy with `git pull` alone, no restart. Local dev runs as `retrospective.service` on port 3001 from `~/.config/retrospective/.env`.

**Read first:** spec `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` · `docs/deployment.md` · debates `docs/debates/` · `.tagteam.json` (maxRounds 5).

**Protocol facts:** Facilitator-only routes go through `requireFacilitator` (`lib/ws/routeKit.js`), which re-reads the role from the database. Export and delete are `lib/ws/exportRoutes.js`; `buildExport` (`lib/exportData.js`) is the single source for every export format. Secrets leave the server only through `sendSecrets` (`lib/ws/linkRoutes.js`).

## Logged, no deadline

Stage 5:
- Export: an open Export menu stays live after a disconnect (Copy waits until the next disconnect); a disconnect during a download is silent; the 1 s per-board gate can briefly block a second facilitator.
- `deleteNow` has no guard for a missing board name (the server still checks the name).
- `facilitator.js` `wire()` is near 30 lines.
- Tests: the ws-delete "never answers close" test exercises the flush path, not the fallback timer; the busy-checkpoint sweep test waits about 5 s; Activity CSV `moved` shows raw column keys.
- `counters` prints only days with rows.
- The `board-actions` Create-action e2e flakes under load (same `select()` race as below).


Stage 4:
- A removed facilitator who was mid-edit loses the draft on the removed screen.
- A tab promoted through another tab's hello has stale links until reload.
- The Tidy stagger is uncapped (about 7.5 s at 300 items).
- No e2e covers drag-into-Actions on a full board, the drag ring, unlink, the Note tool making an action, the chime/mute, or the reduced-motion flash and 00:00.
- The link-click flash starts with the pan, not after it.
- `actionUnder` picks the first of overlapping actions.
- Unanswered refs stay pending until disconnect.
- Three links with no owner show three lines.
- The editor overlaps an action's footer.
- `board-actions` `select()` races the Create-action pan, so it is fragile under load.
- The stagger e2e is frame-timing sensitive.
- Link storage: a lock rejection (e.g. storage quota) is unhandled and skips the panel refresh; Invite can show while the tab's generation lags and then copies nothing; a fragment merge is dropped if a clear is queued ahead of it; the no-Web-Locks path is unit-tested only; a refused stored link leaves a secret-less record with no expiry (can list a dead board on the splash); `forgetBoard` deletes the record outside the lock (a queued epoch-0 event can restore an already-dead secret).
- Code tidy-ups:
  - `boardState` runs `linksByAction` twice;
  - `endForbiddenEdit` evaluates `isLive` twice;
  - the timer `start` lambdas are duplicated;
  - `moderationRoutes` imports helpers from `linkRoutes`;
  - `applyUntidy` has no `deleted_at` check (unreachable);
  - the harness `nextOfType` bound is per message.

Stage 3 client:
- One intermittent e2e failure is undiagnosed ("Delete on the keyboard removes the selected note").
- `link.send` delivers between socket open and welcome.
- The overlay lags during a drag of the edited note.
- A drag sent on `held` leaves `sentAt` unset.
- `beforeunload` is always registered (Firefox bfcache).
- The ref label overlaps full notes.
- A two-finger touch with the Note tool armed can place a note.
- Re-arming the Note tool before the first `item_created` leaves the first note empty.
- A refused delete gives no feedback.
- e2e helper duplication.

Earlier:
- Move `MAX_LIVE`/`KEEP_DELETED`/activity `MAX_ROWS` into `LIMITS`.
- Lease expiry scans all leases per message.
- `mutate` hides an async misuse's rejection.
- The Turnstile outage path consumes the creation quota.
- The fixed-window limiter allows 2× bursts.
- An orphan participant is left if welcome throws after create.
- The expiry rule is duplicated in `isExpired` and the sweep SQL.
- `board.css` is over 700 lines (CSS isn't linted).
- There is a clone-URL placeholder in `docs/deployment.md`.

# Handover — Retro Whiteboard

**Current position (2026-12-06):** The rebuild has been live on sprintretro.uk since 2026-12-04; `docs/deployment.md` records the cutover. The board layout redesign, story 1, merged as PR #22 (`fc10449`). It adds a board header with one Board options menu, a toolbar (+ Add note, the timer group, Tidy), a zoom footer, a collapsible Team panel that becomes a drawer below 1280 px, and participant ⋯ menus. It is front-end only and **not yet deployed**: production was last recorded at `275b1dd`, before PR #20 (the free tools band) as well, so check `git log -1` on the box. Static changes deploy with `git pull` alone, no restart. The PR body lists the Minors logged for it, and #21 is the pre-existing Remove-while-offline gap.

**Next:**
- Deploy PR #22 and check the board at desktop, tablet and phone widths.
- Story 2 of the redesign (per-column add, keyboard note placement, no empty note left on cancel). The brief is `docs/superpowers/specs/2026-12-06-board-ui-ux-handoff.md`; story 1's spec records the split. The empty-note fix touches the WebSocket protocol, so design it with David.
- Still open from 2026-12-04:
  - the PR #7/#8 manual-check rows;
  - whether `feature/scrum-poker-handover` moves to the Scrum Poker repo;
  - optionally, Apache compression and static caching.

Local dev runs as `retrospective.service` on port 3001.

**Read first:** specs `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` and `2026-12-06-board-layout-design.md` · `docs/deployment.md` · debates `docs/debates/` · `.tagteam.json` (maxRounds 5).

**Protocol facts:** Facilitator-only routes go through `requireFacilitator` (`lib/ws/routeKit.js`), which re-reads the role from the database. Export and delete are `lib/ws/exportRoutes.js`; `buildExport` (`lib/exportData.js`) is the single source for every export format. Secrets leave the server only through `sendSecrets` (`lib/ws/linkRoutes.js`).

## Logged, no deadline

Stage 5:
- Export: a disconnect during a download is silent; the 1 s per-board gate can briefly block a second facilitator.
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

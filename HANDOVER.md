# Handover — Retro Whiteboard

**Current position (2026-12-06):** The rebuild has been live on sprintretro.uk since 2026-12-04; `docs/deployment.md` records the cutover. The board layout redesign is done and deployed: story 1 (layout, PR #22) and story 2 (note creation, PR #24), plus PR #25. Production is at `0a41eee`. In story 2:
- New notes are local drafts with Save and Cancel, and nothing is sent until they are saved. Clicking away saves a draft that has text; only Cancel discards one. David chose to keep Save: it is the only touch path to resend after an ambiguous disconnect.
- Every column has "+ Add note" / "+ Add action" and "Expand" buttons in an HTML strip above the canvas.
- Enter or Space on + Add note opens an "Add to…" column menu (keyboard only, by David's ruling).
- PR #25 made the draft's Save and Cancel 32 px, centred under the note's edge, and clamped to the stage width.

PR #24's body lists what was logged rather than fixed, and the judgement calls. #23 is a pre-existing Low (note text limit counts code points; zod unpinned). #21 is the Remove-while-offline gap. PR #25 logged that a foot wider than the whole stage (a 320 px notice on a very narrow viewport) can still overflow.

**Next:**
- Restart the local `retrospective.service` (:3001); it still runs the server from before story 2.
- Still open from 2026-12-04:
  - the PR #7/#8 manual-check rows;
  - whether `feature/scrum-poker-handover` moves to the Scrum Poker repo;
  - optionally, Apache compression and static caching.

Local dev runs as `retrospective.service` on port 3001.

**Read first:** specs `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md`, `2026-12-06-board-layout-design.md` and `2026-12-06-board-note-creation-design.md` · `docs/deployment.md` · debates `docs/debates/` · `.tagteam.json` (maxRounds 5).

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

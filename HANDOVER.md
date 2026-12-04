# Handover — Retro Whiteboard rebuild

**Current position (2026-12-04):** Stage 3 (Canvas client) is complete on `feat/whiteboard-stage3`. It was built through subagent-driven development, with a per-task review, a whole-branch review and ChatGPT's stage review (agreed in round 3). It had one fix wave plus one follow-up fix for a defect ChatGPT named. The PR is open for David to merge. David waived real Safari, manual IME and real iPad checks (recorded in the plan); the WebKit project, the CDP IME test and the emulated `ipad` project cover them.

**Next:** once the Stage 3 PR merges, write the Stage 4 plan (Facilitator) against the code as built, and take it through a TagTeam debate before building.

**Read first:** spec `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` · roadmap `docs/superpowers/plans/2026-12-03-whiteboard-roadmap.md` · Stage 3 plan `docs/superpowers/plans/2026-12-04-whiteboard-stage3-canvas.md` · debates `docs/debates/` · `.tagteam.json` (maxRounds 5).

## Carried forward — must land in the named stage

**Stage 4 plan**
- `edit_renew` must re-check `canChangeText` and release with `forbidden` on failure (reachable once roles can be revoked); add a revoked-facilitator-mid-edit test.
- **Lock (David, 2026-12-03):** Lock retires the current team link; existing members' tokens still rejoin; Share on a locked board issues a fresh team link. `lib/ws/hello.js` `lockedOut` currently refuses member token rejoins on locked boards — change it.
- Client must clear only `retro.facil.<id>` on facilitator role loss (no client branch exists yet; Stage 1 never bumps `facilitator_gen`).
- Presence counts sockets that are already closing → spurious `too_many_sockets`/`full` on fast reloads.
- Client role loss (Stage 4 makes roles revocable): `canChangeText` gating on the client (note menu, Restore, double-click edit) must follow `team` updates; the server stays the authority.

**Stage 5 plan**
- Old `retros.db` cutover: backup, 30-day retention, destruction.
- Maintenance `sweep` while the service holds a read transaction can throw `CheckpointIncompleteError` — retry or relax the checkpoint requirement for maintenance commands.
- `. ./.env` (bash) and systemd `EnvironmentFile` parse quotes/`$` differently — keep env values plain or document.

## Logged, no deadline
Stage 3 client: one undiagnosed intermittent e2e failure ("Delete on the keyboard removes the selected note", seen once) · `link.send` delivers between socket open and welcome · overlay follows a note only on view changes/renders (lags during a drag of the edited note) · drag sent on `held` leaves `sentAt` unset (a second drag within 50 ms possible) · `beforeunload` sets only `preventDefault` and is always registered (Firefox bfcache) · ref label overlaps the text box bottom on full notes · two-finger touch while the Note tool is armed can place a note · re-arming the Note tool before the first `item_created` leaves the first note empty · refused delete gives no feedback · no e2e for the shrink-fade or the Delete key in a text field · e2e helper duplication (probe/settle) and some `cat.close()` outside `finally`.
Earlier: Move `MAX_LIVE`/`KEEP_DELETED`/activity `MAX_ROWS` into `LIMITS` · lease expiry scans all leases per message · `mutate` hides an async misuse's rejection · `routeKit.commit` re-throw untested · delay/clock-stub fragility in some ws tests · 300-holds test paced near the 80/s limit · Orphan participant if welcome throws after create · expiry rule duplicated in `isExpired` and sweep SQL · hello-timeout test waits a real 5 s · Turnstile outage consumes creation quota · fixed-window limiter allows 2× bursts · `createApp` checks only `db` · fragment visible until JS modules load · truncated board id gives a plain 404 that keeps the fragment · `board.css` is 714 lines (CSS isn't linted) · `scripts/theme-manifest.txt` lists files that don't exist (suite-owned) · `migrate` command kept in `db-maintenance.js` though docs no longer use it · clone-URL placeholder in `docs/deployment.md`.

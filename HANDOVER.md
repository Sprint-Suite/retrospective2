# Handover — Retro Whiteboard rebuild

**Current position (2026-12-03):** Stage 2 (Realtime core) is complete on `feat/whiteboard-stage2`: built through subagent-driven development, per-task and whole-branch reviewed, one fix wave landed, ChatGPT stage review answered. PR open for David to merge.

**Next:** once the Stage 2 PR merges, write the Stage 3 plan (Canvas client) against the code as built, and take it through a TagTeam debate before building.

**Read first:** spec `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` · roadmap `docs/superpowers/plans/2026-12-03-whiteboard-roadmap.md` · debates `docs/debates/` · `.tagteam.json` (maxRounds 5).

## Carried forward — must land in the named stage

**Stage 3 plan**
- First task: a parity test that `public/js/board-state.js` `BOARD` matches `lib/geometry.js` `GEOMETRY` (drift makes clamped client geometry fail the schema, which closes the socket).
- Editor acceptance (ChatGPT stage-2 review): (a) while a draft is dirty, note/action creation is disabled; if a create is in flight when the draft becomes dirty, on the own `item_created` send `edit_end` for the new item and `edit_start` for the draft's item, and on `being_edited` keep the draft with the conflict message. Test: create in flight, draft dirtied, old lease reacquired. (b) the editor is read-only from Save until the save resolves; `stale`/`being_edited` restore an editable editor with the draft intact; `item_edited` closes it; a disconnect or no reply within 10 s also restores an editable editor with the draft kept. Tests: typing between Save and ack is impossible and no text is lost; lost-ack recovery.
- The Restore list must come from deleted items, not activity rows (the 2000-row prune can drop a `deleted` row; items purged past 500 answer `gone`).
- Render incrementally; the debug view's full re-render on every `dragging` must not be copied.

**Stage 4 plan**
- `edit_renew` must re-check `canChangeText` and release with `forbidden` on failure (reachable once roles can be revoked); add a revoked-facilitator-mid-edit test.
- **Lock (David, 2026-12-03):** Lock retires the current team link; existing members' tokens still rejoin; Share on a locked board issues a fresh team link. `lib/ws/hello.js` `lockedOut` currently refuses member token rejoins on locked boards — change it.
- Client must clear only `retro.facil.<id>` on facilitator role loss (no client branch exists yet; Stage 1 never bumps `facilitator_gen`).
- Presence counts sockets that are already closing → spurious `too_many_sockets`/`full` on fast reloads.

**Stage 5 plan**
- Old `retros.db` cutover: backup, 30-day retention, destruction.
- Maintenance `sweep` while the service holds a read transaction can throw `CheckpointIncompleteError` — retry or relax the checkpoint requirement for maintenance commands.
- `. ./.env` (bash) and systemd `EnvironmentFile` parse quotes/`$` differently — keep env values plain or document.

## Logged, no deadline
Move `MAX_LIVE`/`KEEP_DELETED`/activity `MAX_ROWS` into `LIMITS` · lease expiry scans all leases per message · `mutate` hides an async misuse's rejection · `routeKit.commit` re-throw untested · delay/clock-stub fragility in some ws tests · 300-holds test paced near the 80/s limit · Orphan participant if welcome throws after create · expiry rule duplicated in `isExpired` and sweep SQL · hello-timeout test waits a real 5 s · Turnstile outage consumes creation quota · fixed-window limiter allows 2× bursts · `createApp` checks only `db` · fragment visible until JS modules load · truncated board id gives a plain 404 that keeps the fragment · `board.css` is 714 lines (CSS isn't linted) · `scripts/theme-manifest.txt` lists files that don't exist (suite-owned) · `migrate` command kept in `db-maintenance.js` though docs no longer use it · clone-URL placeholder in `docs/deployment.md`.

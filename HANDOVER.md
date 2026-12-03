# Handover — Retro Whiteboard rebuild

**Current position (2026-12-03):** Stage 1 (Foundation) is complete on `feat/whiteboard-rebuild`: built, per-task reviewed, whole-branch reviewed, ChatGPT stage review agreed and all fixes landed. Pushed; PR #5 (Sprint-Suite/retrospective2) open for David to merge.

**Next:** once PR #5 merges, write the Stage 2 plan (Realtime core) against the code as built, and take it through a TagTeam major-refactor debate before building.

**Read first:** spec `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` · roadmap `docs/superpowers/plans/2026-12-03-whiteboard-roadmap.md` · debates `docs/debates/` · `.tagteam.json` (maxRounds 5).

## Carried forward — must land in the named stage

**Stage 2 plan**
- Narrow CSP `connect-src` from `wss: ws:` to the public origin's `wss://` host.
- Bind the server to `127.0.0.1` (nginx fronts it).
- Internal-error logging: include stack (never message text that may hold user input).
- Pre-auth socket that sends its own close then holds TCP keeps its slot 30 s: set `WebSocketServer` `closeTimeout` to `LIMITS.terminateFallbackMs`; `unref()` the teardown fallback timers.
- Set `boards.ever_had_item = 1` when the first item is created (until then every board is swept at 24 h).

**Stage 4 plan**
- **Lock (David, 2026-12-03):** Lock retires the current team link; existing members' tokens still rejoin; Share on a locked board issues a fresh team link. `lib/ws/hello.js` `lockedOut` currently refuses member token rejoins on locked boards — change it.
- Client must clear only `retro.facil.<id>` on facilitator role loss (no client branch exists yet; Stage 1 never bumps `facilitator_gen`).
- Presence counts sockets that are already closing → spurious `too_many_sockets`/`full` on fast reloads.

**Stage 5 plan**
- Old `retros.db` cutover: backup, 30-day retention, destruction.
- Maintenance `sweep` while the service holds a read transaction can throw `CheckpointIncompleteError` — retry or relax the checkpoint requirement for maintenance commands.
- `. ./.env` (bash) and systemd `EnvironmentFile` parse quotes/`$` differently — keep env values plain or document.

## Logged, no deadline
Orphan participant if welcome throws after create · expiry rule duplicated in `isExpired` and sweep SQL · hello-timeout test waits a real 5 s · Turnstile outage consumes creation quota · fixed-window limiter allows 2× bursts · `createApp` checks only `db` · fragment visible until JS modules load · truncated board id gives a plain 404 that keeps the fragment · `board.css` is 714 lines (CSS isn't linted) · `scripts/theme-manifest.txt` lists files that don't exist (suite-owned) · `migrate` command kept in `db-maintenance.js` though docs no longer use it · clone-URL placeholder in `docs/deployment.md`.

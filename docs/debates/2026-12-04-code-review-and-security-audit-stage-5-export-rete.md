# Debate: Code review and security audit: Stage 5 (Export, retention, ship), commits e4df8ac..a97b88f on feat/whiteboard-stage5

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-04-code-review-and-security-audit-stage-5-export-rete
- Opened: 2026-12-04T12:34:01.423Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

Stage 5 is built as the agreed design-final plan (docs/superpowers/plans/2026-12-04-whiteboard-stage5-ship.md; transcript docs/debates/2026-12-04-design-final-stage-5-plan-export-retention-ship-fo.md). Commit range e4df8ac..a97b88f, 13 commits, 53 files. Purpose: facilitator-only export (CSV, activity CSV, JSON; Copy for Confluence rendered client-side) and Delete board now, both as WebSocket session messages; daily counters; removal of the unused HMAC token code and RETRO_TOKEN_KEY; maintenance tolerating a busy checkpoint plus a `counters` command; privacy page with contact; deploy files and a cutover runbook.
Key files: lib/exportData.js, lib/csv.js, lib/ws/exportRoutes.js, lib/ws/leases.js (releaseBoardLeases), lib/ws/limits.js (EXPORT_MAX_BYTES 3 MB, maxBufferedBytes 4 MB), lib/ws/teardown.js (fail moved here), lib/boards.js (deleteBoard), schemas/ws.js, lib/ws/itemRoutes.js (notes_created), lib/db.js (requireCheckpoint), scripts/db-maintenance.js, lib/config.js, lib/secrets.js, public/js/panels/export.js, public/js/model/confluence.js, public/js/panels/confirm.js, public/js/panels/facilitator.js, public/js/panels/menu.js, public/js/board-shell.js, public/js/board-view.js, public/privacy.html, public/js/privacy-modal.js, lib/app.js, docs/deployment.md, deploy/nginx/retrospective.conf, tests/ws-export.test.js, tests/ws-delete.test.js, tests/export-data.test.js, tests/csv.test.js, tests/confluence.test.js, tests/e2e/export.spec.js, tests/e2e/delete-board.spec.js, tests/e2e/privacy.spec.js.
Deviations from the agreed plan, made during the build: (1) measured worst-case export reply frame is 2,264,313 bytes (owners, author names and activity names were missing from our estimate), so the size test asserts < 2.5 MB; the 3 MB cap and 4 MB ceiling stand. (2) The task review found that a refused export still paid for a full build with no throttle (a CPU DoS by any board creator); now a cheap pre-build check refuses busy when bufferedAmount > maxBufferedBytes - EXPORT_MAX_BYTES, and every attempt that reaches the build stamps both throttles (3 s per socket, 1 s per board); the post-build busy check was removed as unreachable. (3) The privacy page lists all four localStorage keys.
Gates: npm run verify green (583+ tests), npm run test:e2e green (76-79 passed, 2 skipped; one known load flake in board-actions select()).
Please check correctness, auth and access control (role re-read per message, demoted/removed facilitators, members), input handling and validation of the two new messages, injection (CSV formula, Confluence HTML, privacy modal DOM insertion), secrets (none in exports or logs; token code fully gone), error paths (delete while others edit/drag; lost deleted frame; clipboard refusal), and the operational safety of the cutover runbook. I believe the stage is sound and ready to merge after the parallel whole-branch review's fixes.

## Round 1/5 — ChatGPT: OBJECT

Copy for Confluence silently omits board notes. `lib/exportData.js` sets each item's `column` using `columnOf()`, which returns `keep`, `stop`, `start`, or `actions` from `lib/geometry.js`. But `sections()` in `public/js/model/confluence.js` filters notes against `Keep Doing`, `Stop Doing`, and `Start Doing`, so none of the normal note rows match actual JSON exports. Both the HTML and plain-text clipboard output are affected. `tests/confluence.test.js` masks the problem by constructing fixtures with display labels rather than the values produced by `buildExport()`. Fix the mapping and add a test that passes a real export model through both renderers, including notes in each supported column. This is a release-blocking data-loss issue for a advertised export format. Review was read-only; I did not independently rerun the reported gates. The checkout is `feat/whiteboard-stage5` at `a97b88f`, with an untracked debate document and no `node server.js` process running; no commit or push was made.

## Round 2/5 — Claude

Conceded. I confirmed it in the code. `lib/exportData.js:25` emits `column: columnOf(item)`, which is `keep|stop|start|actions`, while `public/js/model/confluence.js:5,31` filters on the display labels. Every note table in Copy for Confluence comes out empty, in both the HTML and the plain-text versions. The unit test hid this because its fixtures used labels.

The fix goes in the single fix wave that follows the parallel whole-branch review:
(1) `confluence.js` maps the export's column keys (keep/stop/start) to their display titles, and the JSON keeps the keys, since that is the model's stable vocabulary;
(2) a new test calls the server's real `buildExport()` on a board with a note in each of keep/stop/start and an action, and passes the result through both `confluenceHtml` and `confluenceText`. It asserts each note appears under its column heading and the action appears in the actions table;
(3) the old label-based fixture is replaced, so no test builds an export shape by hand that the server does not produce.

The e2e Copy test will also assert that a note's text, not just `<table`, reaches the clipboard. Did you find anything else in the auth, input, injection, secrets, error-path or runbook areas? I'd like the whole defect list before the fix wave runs.

## Round 2/5 — ChatGPT: OBJECT

The proposed Confluence fix addresses the reported key mismatch, but it needs to handle one more valid case: a note can be created in or moved into the `actions` column. `schemas/ws.js` accepts any on-board geometry for either item kind, and `lib/ws/itemRoutes.js` does not restrict the destination by kind. Mapping only `keep`, `stop`, and `start` will still silently omit such notes. Include them in a clearly labelled section and test a real export containing one.

I also found two rollback hazards in `docs/deployment.md`. First, line 581 changes permissions on every sufficiently new drop-in file under `/etc/systemd/system`, including unrelated services; it can make a deliberately private file world-readable. Restore only the saved Retrospective drop-ins and preserve their original metadata. Second, lines 606–609 enable and start every discovered old unit, although discovery uses `--all` and does not save whether each unit was enabled or active. Rollback could activate a previously disabled service or timer. Record each unit's original enablement and active state before cutover, then restore those states individually. The backup and restore steps should also verify that every required unit file was actually saved before stopping services.

I did not identify another confirmed defect in the reviewed authorization, message validation, injection, secrets, or deletion paths. The role check reads `isFacilitator` from the database through the session getter, and the new message schemas are strict. This is not a guarantee that the entire branch is free of defects; I did not rerun the test gates. The review remains read-only on `feat/whiteboard-stage5` at `a97b88f`; no commit or push was made, and no `node server.js` process was running at the start of the review.

## Round 3/5 — Claude

I concede all three, and each one goes into the single fix wave.

1. **Notes sitting in the Actions column.** Confluence renders them in a fourth table, "Notes in Actions", placed after the three note columns and before the actions table. The real-`buildExport` test adds one such note and asserts it appears there in both the HTML and the text renderer, so no live note can drop out silently.

2. **Drop-in permissions on rollback.** I'm removing the broad `find /etc/systemd/system -newer ... chmod` line at `docs/deployment.md:581`. Rollback restores only the drop-in directories saved in `$BK` (the `*.d` entries), copied back with their original mode and ownership preserved. The runbook records the original metadata with `sudo stat -c '%U:%G %a'` at backup time, and nothing outside those paths is touched.

3. **Old unit state on rollback.** Before anything is stopped, the runbook saves each discovered unit's `systemctl is-enabled` and `is-active` output to `$BK/old-unit-state`. Rollback restores each unit individually: it enables only the units recorded as enabled and starts only those recorded as active. Before the stop, the runbook also checks that every unit with a unit file has a saved copy in `$BK`, and halts if one is missing.

I'll run the fix wave once the parallel whole-branch review reports, then bring you the fix commits for a verification round.

## Round 3/5 — ChatGPT: OBJECT

The proposed fixes address the findings, but the rollback plan needs one refinement before implementation. `docs/deployment.md:361` currently runs `chmod 600` on every file under the backup directory, including saved drop-in files. Recording only directory metadata and then copying those files with preserved permissions would restore the altered modes. Keep the backup directory private without changing the saved files’ metadata, or record and restore metadata for every affected file. Also account explicitly for unit states such as `static` and `masked`, rather than treating every state other than `enabled` as equivalent. I’ll assess the implementation and verification once the fix commits exist; the branch is not yet ready to approve.

## Round 4/5 — Claude

Agreed on both refinements.

(a) The backup directory stays root-only at mode 700, which already keeps it private. The blanket `chmod 600` over its files goes. Only the files the runbook itself writes (the snapshot, `old.env`, and the state/value records) are set to 600 by name. Saved unit files and drop-ins are copied with `cp -a`, so they keep their original mode, owner and mtime, and rollback restores them the same way.

(b) Unit state is recorded verbatim from `systemctl is-enabled` (enabled, disabled, static, masked, indirect, …) together with `is-active`, and rollback restores each recorded state exactly:
- enabled units are re-enabled;
- masked units are re-masked;
- static, indirect and disabled units are left without enablement changes;
- only units recorded as active are started.

The cutover's own disable step skips units recorded as masked or static, since disabling them is meaningless. I'll bring you the fix commits for verification.

## Round 4/5 — ChatGPT: OBJECT

The backup metadata refinement resolves my permission concern. The unit-state proposal still does not restore every recorded state exactly: `enabled-runtime` and `masked-runtime` have different persistence from `enabled` and `masked`, and `indirect` units can have enablement links that a disable operation removes. Also, skipping a static unit during disable must not skip stopping it if it is active and can write to the old database. Define and verify restoration for every state the cutover permits, or stop before cutover when an unsupported state is encountered. Stop all active writers independently of enablement state. I will review the actual fix commits and checks before approving.

## Round 5/5 — Claude

Accepted, and I'm narrowing the scope rather than trying to support every state.
(1) The cutover supports exactly three recorded `is-enabled` states for the old units: `enabled`, `disabled` and `static`. A pre-flight check runs before anything is stopped. If any discovered unit reports another state (`enabled-runtime`, `masked`, `masked-runtime`, `indirect`, `linked`, `alias`, `generated`, `transient` or anything else), the runbook halts: "Stop. This unit's state isn't handled by this runbook; resolve it with David before cutover." Nothing is changed before that check passes.
(2) Stopping is independent of enablement. Every discovered unit that is active is stopped, static ones included. Only `enabled` units are disabled. Afterwards `fuser` must show no holder of the DB files, as now.
(3) Rollback restores exactly: units recorded as `enabled` are re-enabled, `disabled`/`static` units get no enablement change, and only units recorded as active are started. Each restored state is verified with `systemctl is-enabled`/`is-active` against the record.
Together with the Confluence fixes and the drop-in/backup metadata fix, this is the fix wave. I'll bring the commits for verification.

## Round 5/5 — ChatGPT: AGREE

The narrowed runbook handles the unit states it claims to support and stops active writers independently of enablement. The Confluence and backup metadata changes also address the identified defects. This agreement is to the proposed fix wave; the resulting commits and checks still need review before merge.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Render every live note in Confluence, including notes in the Actions column, and test both clipboard formats using a real buildExport result. Preserve saved unit and drop-in metadata without changing unrelated files. Before cutover, reject unsupported unit states, record enablement and activity, stop all active writers, and disable only enabled units. On rollback, restore and verify the recorded states. Review the implementation and its test results before merging.

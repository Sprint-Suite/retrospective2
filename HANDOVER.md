# Handover — Retro Whiteboard rebuild

**Current position (2026-12-04):** Stage 4 (Facilitator) is complete on `feat/whiteboard-stage4`. It delivers Tidy/Undo tidy, the shared timer, actions (Create action, drag into Actions, drop on an action, links, owner) and moderation (Remove, Lock, Share/Issue new team link, Regenerate facilitator link), plus per-secret link generations in the browser. It was built through subagent-driven development, with a per-task review, a whole-branch review and ChatGPT's stage review, and had one fix wave plus follow-ups from ChatGPT's fix-wave debate (cross-tab link storage serialized with Web Locks). David ruled on the one escalation: add a role epoch to the browser's link storage. The PR is open for David to merge.

**Next:** once the Stage 4 PR merges, write the Stage 5 plan (Export, retention, ship) against the code as built, and take it through a TagTeam debate before building.

**Read first:** spec `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` · roadmap `docs/superpowers/plans/2026-12-03-whiteboard-roadmap.md` · Stage 4 plan `docs/superpowers/plans/2026-12-04-whiteboard-stage4-facilitator.md` · debates `docs/debates/` · `.tagteam.json` (maxRounds 5).

**Protocol facts Stage 5 builds on:** Facilitator-only routes go through `requireFacilitator` (`lib/ws/routeKit.js`). Secrets leave the server only through `sendSecrets` (`lib/ws/linkRoutes.js`). Items reach the wire only through `wireItem`/`wireItems` (`lib/items.js`); actions carry `owner` and `links: [{ noteId, number }]`, and a link to a purged note keeps its number. Board-level state is the `board` object (`lib/ws/boardEvents.js`). Browser link storage is serialized with Web Locks (`public/js/session.js`, rules in `public/js/model/links.js`); a browser without Web Locks cannot share links.

## Carried forward — must land in Stage 5

- Export (CSV/JSON/Confluence) must read links via `linksByAction`: a link whose note is deleted or purged shows `#14 (deleted)`, and owner is free text.
- Delete now: the HMAC HTTP token must be revoked by Remove and by Regenerate (both end sessions).
- An offline facilitator who keeps the role after another facilitator's removal holds stale links until they Regenerate or Share; Stage 5's UI copy may mention it.
- Old `retros.db` cutover: backup, 30-day retention, destruction.
- A maintenance `sweep` run while the service holds a read transaction can throw `CheckpointIncompleteError`. Retry it, or relax the checkpoint requirement for maintenance commands.
- `. ./.env` (bash) and systemd `EnvironmentFile` parse quotes and `$` differently, so keep env values plain or document it.
- Local dev units `retrospective.service`/`retro-ws.service` crash-loop ("PUBLIC_ORIGIN is required"; CHDIR error). Fix the local env when deploy files are rewritten.

## Logged, no deadline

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
- `scripts/theme-manifest.txt` lists files that don't exist (suite-owned).
- There is a clone-URL placeholder in `docs/deployment.md`.

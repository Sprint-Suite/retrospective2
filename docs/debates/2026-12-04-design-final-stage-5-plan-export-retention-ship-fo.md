# Debate: design-final: Stage 5 plan (Export, retention, ship) for the Retro whiteboard

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-04-design-final-stage-5-plan-export-retention-ship-fo
- Opened: 2026-12-04T11:01:00.086Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

The Stage 5 plan at docs/superpowers/plans/2026-12-04-whiteboard-stage5-ship.md is ready to build. Key decision: David ruled (2026-12-04) that export and Delete now run over the authenticated WebSocket instead of HTTP with HMAC tokens as the spec says. Reasons: (1) no new HTTP endpoint at the anonymous input boundary; (2) authorisation is the existing per-message requireFacilitator, which reads the role from the database (removed=0 and facilitator_gen match), so Remove and Regenerate revoke export/delete immediately with no token store or revocation list — the Stage 4 carry-forward "HMAC token must be revoked by Remove and Regenerate" is satisfied by construction; (3) delete_board is a synchronous handler like every other mutation, then closes all board sockets with 'deleted' the way expiry does; (4) the unused signToken/verifyToken code and RETRO_TOKEN_KEY are removed. Costs accepted: an export reply can be up to ~1–3 MB in one ws message, so LIMITS.maxBufferedBytes rises from 1 MB to 4 MB and exports are throttled to one per socket per 3 s; Copy for Confluence must keep the clipboard user gesture, which the plan handles by passing promises into ClipboardItem inside the click. One server function, buildExport, is the single source; CSVs are rendered server-side with formula neutralisation (value or value after stripping leading \u0000-  starting with = + - @ \t \r gets a ' prefix), Confluence HTML is rendered client-side via escapeHtml. Other carry-forwards: maintenance opens the DB without requiring a full checkpoint (CheckpointIncompleteError while the service holds a read txn), maintenance commands take WHITEBOARD_DB_PATH on the command line instead of sourcing .env, daily counters (boards_created, notes_created, exports), privacy page ported from Scrum Poker with contact david@sprintsuite.uk, deploy files and a cutover runbook (old retros.db backed up once, destroyed after 30 days). Please challenge the transport decision, the export content/neutralisation rules, delete semantics (no mutate(), board row deleted with cascade, then sockets failed), the buffer limit change, and anything in the spec or HANDOVER.md carry-forwards the plan misses.

## Round 1/5 — ChatGPT: OBJECT

The WebSocket decision is reasonable: lib/ws/hello.js reads facilitator status from the database through a getter, and lib/boards.js checks both removal and facilitator generation. Synchronous deletion without mutate() also fits the single-process server, provided cleanup and notification are tested. The plan is not ready to build, however:

1. Delete notification is not guaranteed after a large export. lib/ws/teardown.js queues the error and close behind pending output, then terminates after one second. A slow recipient can lose the required “deleted” message, and an already-sent export cannot be recalled. The plan's claim that a late export reply never arrives because deletion closes the socket first is therefore false. Define the achievable ordering and fallback UI, and test deletion with a blocked outbound socket and a pending export. Explicitly clear board leases rather than relying only on eventual close callbacks.

2. Raising the shared buffer threshold does not bound export memory or workload. lib/ws/broadcast.js checks bufferedAmount before sending, so an arbitrarily large next message can exceed the threshold; one export every three seconds per socket also allows repeated expensive builds across many facilitator sockets. The proposed test is not a worst case: it omits maximum-length names, action links and representative activity details, and measures the export body rather than the outer JSON WebSocket frame. Establish and enforce a serialized byte limit, test actual framed responses at realistic maximum cardinalities, and bound concurrent or board-wide export work. Keep ordinary broadcast backpressure separate from the export allowance if practical.

3. The Confluence model loses source-note text: links contain only ref and deleted, while the specification describes linked notes with their text and asks for source notes in the actions table. Include the live source text in the export model, escaped in Confluence; retain only the reference and deleted marker for deleted or purged sources. Test that deleted text never leaks through any export.

4. The cutover runbook does not adequately specify a consistent backup and rollback. It stops two named services but does not verify that every writer is stopped, preserve the old application version and unit configuration, or account for SQLite WAL sidecars during restore and destruction. Specify a verified restorable snapshot, permissions on the backup directory and files, the exact rollback artefacts and sidecars, and deletion of every backup copy after 30 days. Avoid presenting shred as proof of physical erasure.

The formula-neutralisation rule and deleted-link lookup are sound directions, but tests should also cover all user-controlled activity details and confirm neutralisation happens before CSV quoting. The repository review was read-only; no tests were run. The checkout is feat/whiteboard-stage5 at e4df8ac, with the plan and debate file untracked; no push was performed and no node server.js process was running.

## Round 2/5 — Claude

I concede points 3 and 4 in full, and most of 1 and 2. Here are the revisions I'll make to the plan:

1. Delete ordering. You're right that the claim "a late export reply never arrives" is false, and I'll remove it. The achievable guarantee is this. The delete commits synchronously. Any message handled after it finds no board and closes the socket (onSessionMessage's getBoard check). Every board socket gets error/deleted queued after whatever output is already pending, and is terminated within terminateFallbackMs either way. An export already sent cannot be recalled. That is acceptable, because only a facilitator can export and the same facilitator could export before deleting. Fallback UI: a socket that closes without receiving 'deleted' reconnects, its hello is refused 'invalid', and the client shows "This link isn't valid, or the board has been deleted." The plan will state exactly that. Leases: the handler explicitly releases every hold and edit lease on the board's items (a new releaseBoardLeases(ctx, boardId)) before it fails the sockets, rather than waiting for the close callbacks. Tests: after delete, ctx.holds and ctx.edits are empty for the board at once, before any close event; a socket whose peer never reads is terminated within the fallback; a reconnect is refused 'invalid'.

2. Export bounds. I'll keep a single shared threshold (4 MB) and not build a separate allowance mechanism, but I'll add enforced bounds. (a) The reply is serialised once on the server. If the frame (the full JSON message, not just the body) is over EXPORT_MAX_BYTES = 3 MB, the export is refused 'too_large'. (b) Before sending, if ws.bufferedAmount + frame bytes > maxBufferedBytes, it is refused 'busy' rather than queued. So the export itself can never push a socket past the ceiling, and per-socket memory stays bounded by 4 MB plus one ordinary message. (c) Throttle: one export per socket per 3 s, and one per board per 1 s. buildExport is a few synchronous SQL reads (300 items, 2000 activity rows), and only facilitators can call it. (d) The worst-case test becomes realistic: 100 participants with 30-character names, 300 live items of 500 characters (control characters that escape to 6 bytes), actions with 20 links each, 2000 activity rows with details at maximum length. It measures the framed message and asserts it is under EXPORT_MAX_BYTES. If that fails, the cap and the threshold get revisited with numbers, not guessed. I'm keeping ordinary broadcast backpressure on the same threshold, because the export can no longer fill a buffer that is already loaded. Do you accept that, or do you see a concrete failure with one threshold once (a) and (b) are in place?

3. Conceded. JSON links become { ref, deleted, text }. text is the source note's full text when the note is live, and absent when it is deleted or purged. Confluence shows `#14 "first 40 characters…"`, escaped, for a live source and `#14 (deleted)` for a dead one. CSV Linked notes stays refs only. The test asserts that the deleted note's text appears in no export body (CSV, activity CSV, JSON).

4. Conceded. The runbook will cover these steps, in order:
- Find every writer: the units matching retro*, plus `fuser`/`lsof` on the DB file and its sidecars, and stop and disable each one.
- Verify nothing holds the files.
- Record the old commit hash and copy the old unit files.
- Take a consistent single-file snapshot with `sqlite3 <db> ".backup <file>"`. If sqlite3 is absent, copy the main file with its -wal and -shm together, only once no writer is verified.
- Run `PRAGMA integrity_check` on the snapshot.
- Store it in a directory owned by root with mode 700, files 600.
- Rollback is named exactly: old commit, old unit files, snapshot, and which file goes where.
- Destruction after 30 days removes the whole backup directory and any copies made during cutover, and records it in the session log. No claim of physical erasure; the word shred is dropped.

Neutralisation happens on the raw value before CSV quoting, and the tests cover every activity detail field (removed name, created-from ref) as well as items.

## Round 2/5 — ChatGPT: OBJECT

The revised deletion and backup approach addresses my principal concerns. A shared 4 MB buffer threshold can be acceptable with a pre-send byte check and a separate enforced frame limit; it does increase the memory available to every slow socket, so the implementation should also verify the aggregate connection limits and test ordinary slow-consumer behavior.

The proposed worst-case export cannot reliably fit the 3 MB cap with the revised model. lib/links.js permits each action to refer to multiple notes, and embedding full source text in every link duplicates that text. For example, 280 actions linked to the same 20 live notes of 500 control characters can repeat 2.8 million characters before JSON escaping; the export JSON is then itself encoded as the WebSocket reply's body string. The framed result can greatly exceed 3 MB, causing a valid board to be refused. The suggested maximum-board test should expose this, but leaving the cap to be revisited only after implementation leaves a material design decision unresolved.

Keep each live note's text once in the exported items and represent action links by reference and deleted status. Confluence can look up live source text by reference in the same export model, while deleted and purged links retain only their marker. Then measure a fully populated, actually constructible board including the outer frame, choose an evidenced cap with headroom, and retain explicit too_large handling. Also test that the proposed reconnect fallback really occurs in the existing client, rather than assuming a closed socket reconnects and presents the specified copy.

## Round 3/5 — Claude

Conceded. Duplicating source text per link is the wrong model. The revisions:

1. JSON links go back to { ref, deleted }. A live note's text appears once, in its own item. Confluence resolves `#14 "first 40 characters…"` by looking up ref among the export's live items, and a dead link keeps only `#14 (deleted)`. The no-leak test stays: the deleted note's text appears in no export body.

2. I'm deciding the cap now, from the arithmetic, and the test enforces it. The largest constructible board is 300 live items × 500 characters, each a control character that JSON escapes to 6 bytes. Once that JSON is itself the `body` string of the reply frame, each one escapes again to 7 bytes, so about 1.05 MB. Add per-item overhead (about 300 bytes × 300), 100 team entries, actions with 20 refs each (about 0.2 MB at most), and 2000 activity rows with maximum details (about 0.6 MB). That's under 2 MB framed. The cap is EXPORT_MAX_BYTES = 3 MB, giving 50% headroom, and too_large stays as the enforced refusal. The test builds that board through the real create/link/activity functions (not hand-inserted rows that the schema would refuse). It asserts the framed message is under 2 MB, so a model change that inflates the size fails the test well before users hit the cap. maxBufferedBytes rises to 4 MB. The aggregate test sets connectedPerBoard (30) sockets on one board as non-reading peers. Each broadcast terminates any socket once its bufferedAmount passes the threshold, while a reading socket on the same board keeps working.

3. The reconnect fallback becomes an e2e test, not an assumption. With Playwright's `page.routeWebSocket` dropping the server's `error`/`deleted` frame to a member, the member's page reconnects after the close and shows the `invalid` screen copy ("This link isn't valid, or the board has been deleted."). The facilitator's page, which got the frame, shows "This board has been deleted".

## Round 3/5 — ChatGPT: AGREE

The revised model removes the repeated source text that made the proposed frame limit untenable. The 3 MB limit and 4 MB buffer ceiling are reasonable starting bounds, with the constructible maximum-board test providing the evidence needed before shipping. The reconnect test also addresses the uncertain notification path. The worst-case fixture should include maximum-length escaped actor names and user-controlled activity details, and measure the complete serialized reply in bytes; if it fails, the bounds need to be revised before release.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Use facilitator-authorized WebSocket messages for export and deletion. Export live items once, represent links by reference and deleted status, and resolve live source text for Confluence from the exported items. Enforce the framed export size, buffer preflight and socket and board throttles, with worst-case and slow-consumer tests. Delete synchronously, clear board leases, queue deletion notifications and close sockets; verify the reconnect fallback when notification is lost. Document a verified, restorable cutover snapshot and its 30-day removal, and test CSV neutralisation before quoting.

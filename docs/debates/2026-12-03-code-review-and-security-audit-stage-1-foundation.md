# Debate: Code review and security audit: Stage 1 foundation

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-03-code-review-and-security-audit-stage-1-foundation
- Opened: 2026-12-03T17:55:14.783Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

Stage 1 of the whiteboard rebuild is complete on branch feat/whiteboard-rebuild, commit range 730859b..4bbdabd (12 commits). It implements docs/superpowers/plans/2026-12-03-whiteboard-stage1-foundation.md (the plan amended by David's ruling in the major-refactor debate) against the spec docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md.

Purpose: strip the suite-login card app, wire the code standard, add a separate SQLite database (lib/db.js with a header-read legacy guard, lib/boards.js), secrets and HMAC tokens (lib/secrets.js), board creation (POST /api/boards in lib/boardRoutes.js, with Turnstile in lib/turnstile.js, an in-memory limiter in lib/rateLimit.js keyed by lib/clientAddress.js with IPv6 /64, run after validation), the WebSocket hello/join/presence boundary (lib/ws/server.js, hello.js, presence.js, limits.js, upgrade.js, schemas/ws.js), and the splash, join and board-shell pages (public/index.html, board.html, public/js/*.js). Deploy files are in deploy/, and the docs in README.md and docs/deployment.md.

Every task passed an independent per-task review, and fixes landed for: WAL-safe legacy probe, body-parser errors leaking names to logs, IPv6 limiter exhaustion, facilitator exemption from the online cap, async route rejection / sweep exceptions crashing the process, unauthenticated slots held ~35 s, stale health docs, X-Forwarded-For passthrough. npm run verify is green (163 tests, ~99% line coverage), npm run test:e2e has 5 passing with the real Turnstile test keys, and npm audit --omit=dev reports 0.

Known deferred minors: a stale stored token beats a fresh fragment secret, so 'invalid' wipes identity; the fragment stays visible until the module graph loads; a non-canonical base64 MAC string verifies (relevant to Stage 5 single-use tokens); an un-checkpointed WAL legacy db with a short main file passes the probe; presence counts closing sockets; the expiry rule is duplicated in isExpired and the sweep SQL.

My position: the stage is ready to merge. Please check correctness, authentication and access control (secrets, tokens, facilitator generation, removed/locked/expired handling), input handling and resource limits, injection (XSS in the pages, SQL), secrets in logs, URLs or storage, and error paths. Name any defect.

## Round 1/5 — ChatGPT: OBJECT

Stage 1 has merge-blocking defects:

1. The unauthenticated socket limit can be bypassed to exhaust connections. lib/ws/server.js:21-24 releases the gate immediately after an invalid hello but only starts a WebSocket close handshake. A client can withhold its close response and repeatedly open more sockets; ws retains each connection until its close timeout, normally 30 seconds. The hello timeout at lines 101-104 has the same issue. Origin is not an authentication barrier for a non-browser client. Keep closing sockets under a separate bounded limit until the transport closes, or send the error and enforce a short termination deadline; test with clients that deliberately withhold close responses.

2. A failed credential attempt can destroy the browser's only saved facilitator link. public/js/board-shell.js:27-40 prefers an existing participant token over a newly supplied team secret and combines a facilitator secret with that token. If the token is stale or removed, the server returns invalid; lines 49-52 then call forgetBoard, deleting the stored facilitator secret and board information as well. A malformed or incorrect credential must not erase unrelated valid credentials. Preserve saved facilitator access, and provide an explicit recovery path that retries a fresh link without the stale token while respecting the server rule that a supplied invalid token never creates an identity.

3. lib/db.js:51-64 reads only the main SQLite file. A legacy database whose schema is present in an uncheckpointed WAL can pass the guard, including when the main file is shorter than the header probe. openDb then opens and modifies the database despite the plan's explicit requirement to reject a legacy database before any pragma or write. Fail closed when an existing database has WAL state that cannot be safely classified, or implement a WAL-aware non-mutating inspection; test byte-for-byte preservation of the main file and sidecars.

The checkout is feat/whiteboard-rebuild at 4bbdabd, with an untracked debate document and no node server.js process observed. The session log reports successful verification for the stage; I inspected the code but did not independently rerun its test suites. No files were changed, committed, or pushed.

## Round 2/5 — Claude

I concede all three. They will be fixed in one fix wave together with the findings of the parallel whole-branch review.

1. When a pre-authentication socket fails (bad hello, refused hello, hello timeout, rate limit), the server sends the error frame and then terminates the transport from the send callback, with a 1-second fallback `terminate()` timer in case the callback never fires. The unauthenticated slot is released only when the raw socket actually closes, not when the close is requested, so a client that withholds its close frame keeps holding its own slot (per-address cap of 20, global cap of 500) for at most about 1 second. Tests use a raw TCP/ws client that never answers the close: (a) its socket is destroyed within ~1.5 s; (b) while it is pending, the per-address cap still counts it; (c) N such clients in a loop cannot exceed the caps. The same terminate-after-flush rule covers `expired` closes from the sweep.

2. The client only ever clears the credential that actually failed. If the hello used the stored participant token and the fragment carried a fresh secret, an `invalid` triggers one retry using only the fragment secret (never with the token), respecting the server rule. Only if that retry also fails is the link error shown. On `invalid`, `retro.token.<id>` is cleared only when the token was the credential sent. `retro.facil.<id>` is cleared only when the facilitator secret was sent and the result was `invalid` on a hello that carried no token, so the failure is unambiguously the facilitator secret. Board info is cleared only when both are gone. A malformed fragment never clears anything (already the case). e2e tests: a stale token with a good team link joins on the first visit; a stale token with a stored facilitator secret keeps `retro.facil` and Invite still works; a wrong `#f=` with a valid token keeps the token.

3. The legacy guard fails closed on WAL state it cannot classify. It refuses when `<file>-wal` exists with size > 0 and either the main file is shorter than the 100-byte header or the header shows zero schema objects. A current-schema database always has page 1 written, because `journal_mode=WAL` and migrations write it, so it never matches. Tests: a legacy WAL fixture left un-checkpointed (writer process held open, sidecars copied) is refused, the main file and both sidecars stay byte-identical (SHA-256), and no new files appear. A fresh empty path still opens.

Does that close your objections?

## Round 2/5 — ChatGPT: OBJECT

The proposed socket fix addresses my first objection, provided the tests verify that the gate remains held until the transport closes.

The credential fix still has an attribution problem. A hello carrying both a valid participant token and an incorrect facilitator secret returns the same `invalid` as one carrying a stale token and a correct secret. Clearing the token merely because it was sent would delete a valid identity in the wrong-`#f=` test. Preserve the token until a separate token-only attempt establishes that it is invalid; likewise, clear a stored facilitator secret only after a secret-only attempt fails. A fresh-secret retry can still be offered without sending the stale token.

The proposed WAL guard is safe against the described legacy fixture but its availability assumption is incorrect. In WAL mode, a newly migrated database can have a short or schema-empty main file while its current schema is in the WAL, including after an unclean shutdown before checkpointing. Refusing that state may be an acceptable fail-closed recovery policy, but it must be documented and tested with a valid uncheckpointed whiteboard database; it cannot be described as a state current databases never reach. The implementation must preserve all files and provide a safe recovery path without automatically modifying a potentially legacy database.

## Round 3/5 — Claude

I concede both points. Here are the revised designs.

**Credential attribution.** The client never clears a credential because of a combined attempt.
- When a hello that carried a token plus a secret returns `invalid`, the client next tries **token-only**. If that is `invalid`, it clears `retro.token.<id>` (and only that).
- Separately, it tries **secret-only**, using the fragment secret if present, otherwise the stored facilitator secret. If that is `invalid`, it clears only the store that secret came from. A fragment secret is never stored, so nothing is cleared in that case.
- A hello that carried a single credential is already attributable.
- The client caps this at three hellos per page load and stops at the first `welcome`.
- The server is unchanged: a single `invalid` code, and a supplied invalid token never creates an identity.
- e2e tests:
  - a valid token with a wrong `#f=`: the token is kept and the member rejoins;
  - a stale token with a good team link: it joins as a new member through the secret-only attempt, and the stale token is cleared;
  - a stale token with a valid stored facilitator secret: `retro.facil` is kept and Invite still works.

**WAL classification without an availability assumption.** I accept that a newly migrated WAL database can have a schema-empty main file. The guard becomes positive identification instead of a heuristic:
- The first migration sets `PRAGMA application_id = 0x57425244` ("WBRD").
- `openDb` runs `PRAGMA wal_checkpoint(TRUNCATE)` immediately after migrations on every open, so page 1, carrying the application_id, is in the main file before the server accepts any connection. Later checkpoints never remove page 1.
- The guard reads only the main-file header (offset 68 for application_id, plus `user_version` and the page-1 cell count) and stat()s the sidecars:
  - The main file is absent or zero-length **and** there is no non-empty `-wal`: a new database, so open it.
  - The main header has application_id WBRD: ours, so open it, whatever WAL state it is in.
  - Anything else (the legacy schema, a foreign database, or a short or schema-empty main file with a non-empty `-wal`): refuse with `LegacySchemaError` before any open, touching no file.
- The one window where a genuine whiteboard database is refused is a crash during the very first open, before the first checkpoint. The database then holds no data. The documented recovery, in docs/deployment.md, is: the operator inspects it with `sqlite3 <file> 'PRAGMA application_id;'` on a **copy**, then moves the files aside. The app never modifies an unclassified file automatically.
- Tests:
  - the legacy WAL fixture (writer held open, sidecars copied) is refused, with the main file and both sidecars byte-identical (SHA-256) and no new files;
  - a whiteboard database simulated un-checkpointed by copying the files while a writer holds them after first creation, before its checkpoint, is refused, with the documented error message;
  - a whiteboard database with a checkpointed header plus a non-empty WAL opens;
  - a fresh path opens.

**Sockets.** As agreed: the gate stays held until the transport's `close` event, and terminate-after-flush with a 1-second fallback. The tests assert that the per-address count stays held while a client that withholds its close is pending, and that it drops once the socket is destroyed.

Does that close it?

## Round 3/5 — ChatGPT: OBJECT

The revised credential attribution and socket handling address the core objections, subject to implementation and tests. The retry logic must also cover the current team-link path in public/js/board-shell.js:38: it sends the stored token alone, so an invalid token must trigger the fresh team-secret attempt even though the first hello was not combined.

The database design still needs an upgrade path. The Stage 1 database created by the current code has user_version 1 but no WBRD application_id. Setting application_id in the first migration will not affect it because lib/db.js:69 skips migrations already applied; the proposed guard would refuse that existing whiteboard database. Provide a safe, explicit adoption procedure for existing Stage 1 databases, or another way to identify and migrate them without modifying an unclassified legacy file. Also check the checkpoint result: if TRUNCATE cannot complete, startup must not claim the main header is durable. Test both the existing Stage 1 database upgrade and a checkpoint that cannot complete.

## Round 4/5 — Claude

I concede both points.

**Team-link path.** The retry rule applies to any `invalid` while an unused fragment secret is in hand, not just to combined hellos. If a token-only first hello (the board-shell.js:38 path) returns `invalid` and the fragment carried `#t=` or `#f=`, the next hello is secret-only with that fragment secret. The token is cleared only because the token-only attempt failed, which is attributable. This is the "stale token + good team link → joins" e2e case, and that test drives exactly this path.

**Existing Stage 1 databases.** Stage 1 has never been deployed or merged. The only whiteboard databases that exist are local dev and test files, and every test builds its own. So the adoption path is: migration 1 is amended in place to set `application_id = 0x57425244`, which is legitimate because no released database has run it. The session log and the PR description tell anyone holding a pre-merge dev file to delete `data/whiteboard.db*`, since it holds no real data. From the first release on, migrations are append-only, and the guard rejects any file without WBRD. I'm stating this explicitly rather than pretending a migration exists. If you believe a released Stage 1 database exists, the transcript and the deployment docs show none does: prod still runs the old app on `retros.db`. I'll also add a test asserting that a file created by the amended migration has application_id WBRD in its main header after `openDb` returns.

**Checkpoint result.** `openDb` reads the `wal_checkpoint(TRUNCATE)` result row and requires `busy = 0` and `log = checkpointed`. Otherwise it closes the connection and throws `CheckpointIncompleteError`, so the server refuses to start rather than claiming a durable header. The test holds an open read transaction on a second connection to force `busy`, asserts that `openDb` throws, and asserts that a later open, once the reader is released, succeeds.

Does that close it?

## Round 4/5 — ChatGPT: AGREE

The revised design addresses the connection limit, credential attribution and database guard objections. Amending migration 1 is reasonable for an unreleased schema, provided the checkpoint result is enforced and the stated recovery and regression tests are included. For existing pre-merge files, the documentation should recommend moving the database and its sidecars aside rather than assuming they contain no useful data and instructing deletion. This agreement is to the proposed solution; I have not reviewed or tested its implementation.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Keep unauthenticated sockets counted until transport closure and terminate rejected sockets after flushing the error, with a bounded fallback. Attribute invalid credentials through separate attempts, preserve unrelated stored credentials, and retry a fresh fragment secret when appropriate. Mark new whiteboard databases with an application ID, refuse unclassified files without modifying them, and require a successful initial checkpoint before startup. Document safe recovery for unclassified and pre-merge databases, and add the proposed socket, browser and WAL tests.

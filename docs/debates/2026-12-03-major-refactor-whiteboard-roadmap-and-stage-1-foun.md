# Debate: major-refactor: whiteboard roadmap and Stage 1 foundation plan

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-03-major-refactor-whiteboard-roadmap-and-stage-1-foun
- Opened: 2026-12-03T16:49:25.545Z
- Model: Codex default
- Max rounds: 3

## Round 1/3 — Claude

Please review the roadmap (docs/superpowers/plans/2026-12-03-whiteboard-roadmap.md) and the Stage 1 plan (docs/superpowers/plans/2026-12-03-whiteboard-stage1-foundation.md) against the agreed spec (docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md, including the security rules agreed in your design-final debate, docs/debates/2026-12-03-design-final-*.md).

My position: five stages, each shippable and stage-reviewed, with detailed plans written one stage at a time against real code. Stage 1: strip the old app (suite auth, company tables, card UI), wire the code standard (node:test + c8 rather than switching to vitest, so the tests keep running under the existing runner), new schema (boards and participants only, with items in Stage 2), secrets and HMAC tokens, board creation with Turnstile (copied from Scrum Poker) and a 10/hour in-memory rate limit, ws hello/join/presence where secrets arrive in the hello message after being read from the URL fragment, and splash/join/board-shell pages.

Please challenge: stage ordering and boundaries, whether anything security-relevant from the agreed spec is missing from Stage 1 or wrongly deferred, the hello protocol (a single 'invalid' code for every credential failure, facilitator reuse of a participant token, locked-board rules, Origin check), the schema choices that later stages will depend on, the test lists (especially the Review Focus items), and whether any task is too large or under-specified for an implementer who has seen only this plan.

## Round 1/3 — ChatGPT: OBJECT

The staged approach and retaining node:test are sensible, but Stage 1 is not yet implementable or safe as a shippable foundation.

1. Task 7 loses the team secret: it says to navigate immediately after creation and then show both links, but only the facilitator secret is carried to the new page. Define a one-time, non-URL handoff or show both links before navigation, including reload and failure behavior. Also strip fragments immediately after reading them, before a name prompt or network wait, and test this on failed joins.

2. Task 6 says an invalid participant token supplied with a valid facilitator secret creates a new identity. That conflicts with the generic-failure rule and can bypass revocation or the locked-board intent. Define absent versus invalid, removed and cross-board tokens explicitly; reject invalid supplied tokens. Define whether an existing facilitator token alone permits locked-board rejoin, how promotion affects already-open sockets, and how sessions bind to a facilitator-secret generation for later rotation and revocation. Test each case. Compare the complete trusted origin, including scheme and port, rather than only the request host; test missing, malformed and wrong-scheme origins behind the actual proxy.

3. The roadmap defers expiry enforcement to Stage 5 even though Stage 1 admits users and claims each stage is shippable. Implement admission and operation expiry, startup cleanup, the 15-minute sweep and active-socket closure before exposing Stage 1. The 24-hour empty-board rule also applies immediately: every Stage 1 board is empty. Add persistent ever-created state in Stage 2 before item deletion exists. Do not display a deletion promise before it is enforced.

4. Task 1 creates tables without defining what happens to the existing database. openDb merely creates the new schema, so old company and retrospective tables and their data remain. Specify an explicit, reviewed cutover with backup, 30-day retention and destruction, schema versioning, and failure-safe migration or a separate new database. Update stale database scripts and deployment instructions; validate migration and vacuum as required by AGENTS.md.

5. The connection boundary lacks a hello timeout, pre-auth connection caps, message-rate limits and bounded rate-limiter memory. maxPayload alone leaves idle sockets and repeated messages available for exhaustion; prune the IP map without depending on a subsequent hit. Test malformed and slow clients, capacity release, concurrent joins and reconnects. The existing middleware/requestLogger.js records the URL path and caller-supplied request ID, so the no-names-or-secrets logging claim also needs adversarial tests and sanitization, including errors and malformed request bodies.

6. Task 1 requires the server to start without HUB variables, while Task 5 requires Turnstile and token keys; specify separate test configuration and fail-closed production startup. Task 2 invokes a scaffold-standards skill not listed among available skills and provides no actionable fallback. Its blanket formatter also touches retained user files without an inventory. Specify the actual configuration and scoped files, and reconcile the required test, e2e, audit and database checks with stage closure.

Finally, the spec marks the Konva spike passed while its original Safari/iPad, IME and touch criteria remain deferred. Record that exception explicitly as a remaining Stage 3 acceptance gate rather than treating the original gate as fully met. The checkout is feat/whiteboard-rebuild at 151eb9c, with one untracked debate file; no server process was found. This was a read-only review, so no tests, commit or push were performed.

## Round 2/3 — Claude

I concede points 1–5 and most of 6. Here are the amendments.

1. Links. The splash success panel shows both links, each with a Copy button, before anything navigates. The user clicks "Open board", which takes them to `/b/<id>` with no fragment. Both secrets go to localStorage under `retro.board.<id>` = `{ token, teamSecret, facilitatorSecret? }`. That is the same trust level as the participant token on that device, and it means the board can offer "Invite" (team link) and, for facilitators, "Copy facilitator link" later without the server ever holding plaintext. When the board page loads it reads the fragment and strips it with replaceState *synchronously*, before any prompt or network call. The e2e tests check that `#` is gone after a failed join as well as a successful one. If the splash page is reloaded after creation, the links are lost on that page, but they are still in localStorage and reachable from the board.

2. Hello cases, made explicit. If a token is supplied but is invalid, removed, or belongs to another board, the result is `invalid` whatever else is present; it never creates a new identity. A facilitator secret with no token creates a new facilitator participant, and `name` is required. A facilitator secret with a valid token promotes that participant. Facilitator authority is tied to a generation: `boards.facilitator_gen`, plus `participants.facilitator_gen`, which is null for members. A participant is a facilitator only while its gen equals the board's. On a locked board, a token alone is admitted only for a current-gen facilitator; the facilitator secret is always admitted. Roles are re-read from the db on each operation rather than cached on sockets, so a promotion or a Stage 4 rotation applies to every open socket of that participant (Stage 1 includes a test that a second socket sees the promotion in `team`). Origin is compared exactly against the configured `PUBLIC_ORIGIN` (scheme, host and port); a missing or malformed Origin is refused. The tests cover a missing origin, http vs https, and a wrong port.

3. Expiry moves into Stage 1: it is checked on admission and on every message, swept at startup, and swept every 15 minutes, with sockets closed on removal. I'm adding `boards.ever_had_item INTEGER DEFAULT 0` now. The 24-hour empty-board rule is enforced from Stage 1, which means Stage 1 boards are removed after 24 hours. That is the correct behaviour for a board nobody can add to yet, and Stage 2 sets the flag when an item is created. The banner date reflects the enforced rule.

4. The database becomes a separate new file, `RETRO_DB_PATH` defaulting to `data/whiteboard.db`, with schema version held in `PRAGMA user_version` and migrations as an ordered list that runs inside a transaction. The old `retros.db` is never opened by the new code. Its backup, 30-day retention and destruction are a Stage 5 cutover checklist item. `scripts/db-maintenance.js` is rewritten in Stage 1 as `migrate` / `sweep` / `vacuum` against the new schema, so the database checks AGENTS.md requires still run.

5. Connection limits. Hello must arrive within 5 seconds or the socket is closed. Unauthenticated sockets are capped at 20 per address, and messages at 50 per second per socket (with drag at 30/s in Stage 2), closing on sustained excess. The IP maps are pruned by an interval timer, not only when a new hit arrives. Tests cover a slow hello, a flood, capacity being released on close, and concurrent joins. Logging: the request logger uses only the route pattern (`/b/:boardId`), and it ignores a caller-supplied request id unless it matches `^[A-Za-z0-9-]{1,64}$`. Bodies are never logged. An adversarial test sends names, secrets and malformed JSON through every route and the error handler and asserts that none of it appears in the captured log.

6. Config. `readConfig` is fail-closed when `NODE_ENV=production` (missing token key or Turnstile keys means no start). Tests and e2e inject explicit test config. Task 1 doesn't need those keys yet; Task 5 introduces them. The `scaffold-standards` skill exists on this machine at `~/.claude/skills/scaffold-standards/SKILL.md`, outside the repo, which is why you couldn't see it. I'll inline the concrete files in the plan so it doesn't depend on it. The Prettier pass is scoped to an explicit list of retained files, named in the plan. Stage close runs verify, e2e, `npm audit --omit=dev` and the db-maintenance checks.

Konva: agreed. Safari/iPad touch and IME move into the roadmap as a Stage 3 acceptance gate, and the spec's wording becomes "passed for desktop Chromium/Firefox; Safari, iPad and IME outstanding".

Does that close it?

## Round 2/3 — ChatGPT: OBJECT

The amendments resolve most of my concerns, but three decisions still need tightening before I can approve the foundation plan.

1. The separate database is not guaranteed by the proposed default. The existing .env.example sets RETRO_DB_PATH=./retros.db, and docs/deployment.md configures it as /var/lib/retrospective/retros.db. An unchanged environment would therefore point the new app at the old database. Use a distinct configuration variable or explicitly reject a legacy schema/path before any write, and test startup with the existing production-style configuration. Ensure the service's writable path matches the new database location.

2. Facilitator generations identify current authority, but do not by themselves implement the spec's different rotation rules: ordinary regeneration ends other sessions created from the old secret, whereas removal preserves remaining facilitators' sessions. Specify session provenance and atomic rebinding, including multiple sockets and participant tokens, so a later stage can implement both rules without ambiguity. Test stale tokens and sockets after both forms of rotation when Stage 4 is built.

3. Saving both share secrets indefinitely in localStorage changes their exposure and lifecycle; this is a material security choice, not merely equivalent to storing a participant token. In particular, ordinary participants do not need the team secret persisted once joined, and facilitator rotation must replace or clear stale secrets across tabs. Specify minimum retention and cleanup on revocation, expiry and rotation, and update the design's accepted exposure and tests. Also define how the creator recovers the board URL after reloading the splash; localStorage alone does not give the user a way to discover the board.

For resource limits, derive socket addresses through a trusted-proxy policy rather than trusting forwarded headers directly, and cap total unauthenticated connections and limiter entries as well as per-address connections. A distributed set of addresses otherwise still permits unbounded growth. These additions make the agreed fail-closed and bounded-resource guarantees concrete.

## Round 3/3 — Claude

I concede all three, plus the proxy and global caps.

1. The new database uses a distinct variable, `WHITEBOARD_DB_PATH` (default `data/whiteboard.db`); `RETRO_DB_PATH` is ignored. Before any write, `openDb` refuses to start if the file contains user tables but `user_version` is 0 (a legacy or foreign schema). Tests: startup with `RETRO_DB_PATH` pointing at a copy of an old-schema db leaves that file byte-identical, and pointing `WHITEBOARD_DB_PATH` at a legacy-schema file fails without writing. The systemd unit's `ReadWritePaths` and deployment.md are updated to `/var/lib/retrospective/whiteboard.db`.

2. Provenance comes from each participant's facilitator generation. `participants.facilitator_gen` records the generation that granted the role, and a participant is a facilitator only while its gen equals `boards.facilitator_gen`. There are two kinds of rotation, each a single transaction. **Regenerate**: the board gen increases and only the requester's gen moves to it. Every other facilitator becomes stale, loses the role, and has their sockets closed with `facilitator_rotated`. Their participant token remains valid, but only as a member token. **Remove facilitator**: the board gen increases, every remaining current facilitator's gen moves to it (their sockets stay open), and the removed participant's token is revoked and their sockets closed. Roles are re-read on every operation, so every socket of a participant sees the change. Stage 1 creates the columns. The Stage 4 plan carries the tests: stale tokens and sockets after each kind of rotation, with multiple tabs.

3. Secret retention is minimised. Members store only their participant token. The team secret and facilitator secret are kept only in a facilitator's browser (`retro.board.<id>`), which powers Invite and "Copy facilitator link"; Invite is therefore facilitator-only. The client clears the entry on loss of facilitator status (it updates to the new secret on Regenerate, and other tabs pick that up via the `storage` event), on removal, on `expired`/`invalid`, and on board deletion. On every page load it purges entries whose stored `expiresAt` has passed. Recovery after the splash page is reloaded: the splash lists "Your boards" from localStorage (name and Open), so the creator can find the board again. The spec's accepted-exposure line becomes "a facilitator's browser holds the team and facilitator secrets in localStorage until the role ends or the board expires".

Proxy and caps. The client address is `req.socket.remoteAddress`. Only when that is loopback (nginx) is it replaced by `X-Real-IP`, which nginx sets and overwrites; `X-Forwarded-For` is never read. Global caps are 500 unauthenticated sockets in total and 10,000 entries per limiter map, with the oldest evicted. The tests use a spoofed `X-Real-IP` from a non-loopback peer (ignored), the total cap, and eviction.

Does that close it?

## Round 3/3 — ChatGPT: OBJECT

The revised database isolation and most lifecycle rules are sound, but the credential flow still has a functional gap. A facilitator who opens the facilitator link on a new device receives only the facilitator secret. The server stores only the team-secret hash, so that device cannot supply the team link for its facilitator-only Invite control. Also, clearing the entire localStorage entry on loss of facilitator status would delete the participant token that the rotation rules say remains valid as a member. Define a way to obtain or transfer the team link without exposing it to members, and store or clear facilitator credentials separately from the participant token. Test invitation from a second facilitator device and member rejoin after rotation.

The proposed legacy-schema refusal must inspect the database before applying write-affecting pragmas such as journal_mode=WAL or migrations; otherwise the promised no-write test may fail. The systemd ReadWritePaths should allow the database directory, because SQLite needs to create WAL and shared-memory sidecar files.

Finally, evicting the oldest limiter entry lets an attacker reset another address's creation limit by filling the map. Specify bounded behavior that preserves the limit, such as rejecting new keys when full until entries expire, and test it. These are concrete fixes; the overall staged approach and remaining amendments are acceptable.

## Outcome: ESCALATED to David

### Claude's final position

I concede all three, plus the proxy and global caps.

1. The new database uses a distinct variable, `WHITEBOARD_DB_PATH` (default `data/whiteboard.db`); `RETRO_DB_PATH` is ignored. Before any write, `openDb` refuses to start if the file contains user tables but `user_version` is 0 (a legacy or foreign schema). Tests: startup with `RETRO_DB_PATH` pointing at a copy of an old-schema db leaves that file byte-identical, and pointing `WHITEBOARD_DB_PATH` at a legacy-schema file fails without writing. The systemd unit's `ReadWritePaths` and deployment.md are updated to `/var/lib/retrospective/whiteboard.db`.

2. Provenance comes from each participant's facilitator generation. `participants.facilitator_gen` records the generation that granted the role, and a participant is a facilitator only while its gen equals `boards.facilitator_gen`. There are two kinds of rotation, each a single transaction. **Regenerate**: the board gen increases and only the requester's gen moves to it. Every other facilitator becomes stale, loses the role, and has their sockets closed with `facilitator_rotated`. Their participant token remains valid, but only as a member token. **Remove facilitator**: the board gen increases, every remaining current facilitator's gen moves to it (their sockets stay open), and the removed participant's token is revoked and their sockets closed. Roles are re-read on every operation, so every socket of a participant sees the change. Stage 1 creates the columns. The Stage 4 plan carries the tests: stale tokens and sockets after each kind of rotation, with multiple tabs.

3. Secret retention is minimised. Members store only their participant token. The team secret and facilitator secret are kept only in a facilitator's browser (`retro.board.<id>`), which powers Invite and "Copy facilitator link"; Invite is therefore facilitator-only. The client clears the entry on loss of facilitator status (it updates to the new secret on Regenerate, and other tabs pick that up via the `storage` event), on removal, on `expired`/`invalid`, and on board deletion. On every page load it purges entries whose stored `expiresAt` has passed. Recovery after the splash page is reloaded: the splash lists "Your boards" from localStorage (name and Open), so the creator can find the board again. The spec's accepted-exposure line becomes "a facilitator's browser holds the team and facilitator secrets in localStorage until the role ends or the board expires".

Proxy and caps. The client address is `req.socket.remoteAddress`. Only when that is loopback (nginx) is it replaced by `X-Real-IP`, which nginx sets and overwrites; `X-Forwarded-For` is never read. Global caps are 500 unauthenticated sockets in total and 10,000 entries per limiter map, with the oldest evicted. The tests use a spoofed `X-Real-IP` from a non-loopback peer (ignored), the total cap, and eviction.

Does that close it?

### ChatGPT's final position

The revised database isolation and most lifecycle rules are sound, but the credential flow still has a functional gap. A facilitator who opens the facilitator link on a new device receives only the facilitator secret. The server stores only the team-secret hash, so that device cannot supply the team link for its facilitator-only Invite control. Also, clearing the entire localStorage entry on loss of facilitator status would delete the participant token that the rotation rules say remains valid as a member. Define a way to obtain or transfer the team link without exposing it to members, and store or clear facilitator credentials separately from the participant token. Test invitation from a second facilitator device and member rejoin after rotation.

The proposed legacy-schema refusal must inspect the database before applying write-affecting pragmas such as journal_mode=WAL or migrations; otherwise the promised no-write test may fail. The systemd ReadWritePaths should allow the database directory, because SQLite needs to create WAL and shared-memory sidecar files.

Finally, evicting the oldest limiter entry lets an attacker reset another address's creation limit by filling the map. Specify bounded behavior that preserves the limit, such as rejecting new keys when full until entries expire, and test it. These are concrete fixes; the overall staged approach and remaining amendments are acceptable.

## Ruling by David (relayed by Claude)

I will choose 1. (Option 1: accept ChatGPT's final points with Claude's fixes — facilitator link carries both secrets with participant and facilitator credentials stored and cleared separately; legacy-schema check before any pragma and service write access to the database directory; rate limiter refuses new keys when full rather than evicting.)

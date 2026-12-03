# Whiteboard Stage 1 — Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the suite-login card app with the whiteboard's foundation: someone creates a board from a splash page, shares the team link, and everyone who joins appears in the Team panel with their own colour.

**Architecture:** Express + `ws` + better-sqlite3, CommonJS, no front-end framework. `server.js` only boots; `lib/app.js` builds the HTTP app, `lib/ws/` owns the socket protocol. Secrets live in URL fragments and are exchanged for a session in the ws `hello` message; only SHA-256 hashes are stored.

**Tech Stack:** Node 20, express 4, ws 8, better-sqlite3 12, zod 4, pino; node:test + c8 for unit/coverage; Playwright for e2e; ESLint/Prettier from `/var/www/CodingStandards`.

**Spec:** `docs/superpowers/specs/2026-12-03-retro-whiteboard-design.md` · **Roadmap:** `docs/superpowers/plans/2026-12-03-whiteboard-roadmap.md`

## Global Constraints

- Thresholds (`/var/www/CodingStandards/core/THRESHOLDS.md`): functions ≤30 lines, cyclomatic ≤10, cognitive ≤15, ≤4 parameters, files ≤400 lines, duplication <3%, coverage ≥80%. Deviations by ADR only, never inline disables.
- Pin every new devDependency exactly (no `^`/`~`).
- Board name 1–60 chars; participant name 1–30 chars (trimmed, my call); ≤30 people connected per board; ≤100 distinct participants ever per board; ≤3 sockets per participant; ws message ≤16 KB.
- Secrets: team secret, facilitator secret, participant token = 32 random bytes, base64url; stored only as SHA-256 hex; never logged, never in responses other than the one that issues them.
- Secrets travel only in URL fragments or ws message bodies — never in a URL path or query string. Team link `/b/<id>#t=<team>`; facilitator link `/b/<id>#f=<facilitator>&t=<team>` (holding the facilitator link already means full control, so carrying the team secret adds no exposure).
- Browser storage: `retro.token.<id>` = participant token (everyone); `retro.facil.<id>` = `{ teamSecret, facilitatorSecret, expiresAt }` (facilitators only); `retro.board.<id>` = `{ name, expiresAt, createdAt }` (no secrets). Loss of facilitator role clears only `retro.facil.<id>`; `invalid`/`expired`/board deleted clear all three; every page load purges entries past `expiresAt`.
- Database: new file via `WHITEBOARD_DB_PATH` (default `data/whiteboard.db`); `RETRO_DB_PATH` and the old `retros.db` are never read or written.
- Board creation: Turnstile (fail closed) + ≤10 creations per address per hour, held in memory; `trust proxy` = `loopback`.
- Client address = `req.socket.remoteAddress`; only when that is loopback (nginx) use `X-Real-IP`. Never read `X-Forwarded-For`.
- Limiter maps hold ≤10,000 keys; when full, **new keys are refused** until entries expire (never evict). Pruned by an interval timer.
- ws: `hello` within 5 s or close; ≤20 unauthenticated sockets per address and ≤500 in total; ≤50 messages/s per socket, closing on sustained excess.
- Config is fail-closed when `NODE_ENV=production` (missing `RETRO_TOKEN_KEY`, `TURNSTILE_*` or `PUBLIC_ORIGIN` → no start); tests inject explicit config.
- Expiry enforced in Stage 1: on admission, on every message, at startup and every 15 minutes (closing sockets). Boards with `ever_had_item = 0` are removed 24 h after creation.
- No IPs, names or note text in logs.
- `PRAGMA secure_delete=ON`, `journal_mode=WAL`, `foreign_keys=ON`.
- Board `expires_at` = `created_at` + 14 days.

## Review Focus

1. **A stranger guesses or replays a link** — a wrong/absent secret, a team secret used as a facilitator secret, or a participant token for another board must all be refused with the same generic error. (Task 4, Task 6 tests.)
2. **Same person, second tab** — reopening the board in the same browser must reuse the participant (same colour), not create a new one, and closing one tab must not mark them offline while the other is open. (Task 6.)
3. **Malformed or oversized ws input** — non-JSON, unknown `type`, extra keys, >16 KB, or messages before `hello` close or reject without crashing the server. (Task 6.)
4. **Names with markup** — `<img src=x onerror=…>` as a board or person name renders as literal text on splash, board header and Team list. (Task 7 e2e.)
5. **Expired board** — opening a link to a board past `expires_at` gets "This board has expired", not a join. (Task 6.)

---

### Task 1: Strip the old app

**Files:**
- Delete: `db.js`, `lib/companyAccess.js`, `lib/upgradeAuth.js`, `schemas/api.js`, `schemas/ws.js`, `public/client.js`, `public/actions.js`, `public/actions.html`, `public/lobby.js`, `public/lobby.html`, `public/join.js`, `public/join.html`, `public/retrospective.html`, `state.sample.json`, `scripts/db-maintenance.js`, tests `company-access`, `upgrade-auth`, `return-to-suite`, `db-schema`, `api-schemas`, `ws-validation`, and `tests/e2e/*.spec.js` except helpers.
- Keep: `lib/logger.js`, `lib/validate.js`, `lib/contrast.js`, `middleware/*`, `scripts/sync-theme.sh`, `scripts/theme-manifest.txt`, `public/css`, `public/fonts`, `public/illos`, `public/sounds`, `public/vendor`, `public/js/licence-*.js`, `public/robots.txt`, and their tests.
- Rewrite: `server.js` → boot only; Create: `lib/app.js`.
- Modify: `package.json` (remove `@suite/auth-client`; `test` script → `node --test tests/`), `.env.example`, `middleware/requestLogger.js` (log the route pattern, not the raw URL; accept a caller `X-Request-Id` only if it matches `^[A-Za-z0-9-]{1,64}$`; never log bodies).

**Interfaces:**
- Produces: `createApp({ logger }) -> express.Application` serving `/health` (`{ ok: true }`), `/robots.txt`, static `public/` with `index: false`, security headers (CSP `connect-src 'self' wss: ws:`), request logger, error handler. Later tasks add parameters by extending this options object.

- [ ] **Step 1:** Delete the files listed. Remove `@suite/auth-client` from `package.json` and run `npm install`.
- [ ] **Step 2:** Write `tests/app.test.js`: `GET /health` → 200 `{ ok: true }`; `GET /` → 404 for now; `GET /robots.txt` → 200; every response carries `Content-Security-Policy`. Extend `tests/pino-request-logger.test.js`: a request to `/b/abc?x=SECRETVALUE` with `X-Request-Id: <script>` logs neither `SECRETVALUE` nor `<script>`.
- [ ] **Step 3:** Run `node --test tests/` → app test FAILS (no `lib/app.js`).
- [ ] **Step 4:** Implement `lib/app.js` and a boot-only `server.js` (load env as now, `createApp`, `http.createServer`, listen on `PORT` default 3001).
- [ ] **Step 5:** Run `node --test tests/` → all PASS; `node server.js` starts with no HUB variables set.
- [ ] **Step 6:** Commit `refactor: strip suite login, company and card UI`.

### Task 2: Wire the code-quality standard

**Files:** Create `eslint.config.mjs`, `prettier.config.mjs`, `.c8rc.json`, `CLAUDE.md`, `.claude/settings.json`, `hooks/dispatch.sh`, `.standards-sha`, `vendor/eslint-config.tgz`; Modify `package.json`.

Follow the `scaffold-standards` skill (greenfield: warnings are errors). Repo-specific choices:
- ESM config files use `.mjs` because the package is CommonJS.
- Coverage: keep `node:test`; add `c8@10.1.3` (exact) with `.c8rc.json` `{ "check-coverage": true, "lines": 80, "functions": 80, "branches": 80, "statements": 80, "include": ["lib/**", "middleware/**"] }`.
- `verify` script: `eslint . && prettier --check . && c8 node --test tests/ && npx --yes jscpd@4.0.5 . --threshold 3 --gitignore --ignore "spike/**,public/vendor/**,docs/**"`.
- `CLAUDE.md` from the template: stop condition copied from the spec's "Stop condition"; weight-earning place = "the anonymous WebSocket/HTTP input boundary: validation, secret/token checks and role checks".
- Ignore `public/vendor/**`, `spike/**`, `docs/**`, `node_modules/**` in ESLint and Prettier.

- [ ] **Step 1:** Wire per `~/.claude/skills/scaffold-standards/SKILL.md`: `npm i -D --save-exact file:vendor/eslint-config.tgz eslint@9.39.5 prettier@3.9.10 c8@10.1.3` (tgz copied from `/var/www/CodingStandards/profiles/typescript/codequalitystandards-eslint-config-1.0.3.tgz`); `eslint.config.mjs` re-exports `@codequalitystandards/eslint-config` with CommonJS `sourceType` for `**/*.js`; `prettier.config.mjs` re-exports its prettier config; `CLAUDE.md` from `/var/www/CodingStandards/templates/CLAUDE.project.md`; `.claude/settings.json` and `hooks/dispatch.sh` from `/var/www/CodingStandards/hooks/`; `.standards-sha` = `git -C /var/www/CodingStandards rev-parse HEAD`. Run `npx prettier --write` only on the retained files: `server.js lib/ middleware/ tests/ scripts/ public/js/licence-*.js playwright.config.js`.
- [ ] **Step 2:** Run `npm run verify` → PASS. Any kept file failing a threshold is fixed now (it is small) — no inline disables.
- [ ] **Step 3:** Commit `chore: wire code-quality standard`.

### Task 3: Schema and board repository

**Files:** Create `lib/db.js`, `lib/boards.js`, `lib/colours.js`; Test `tests/boards.test.js`, `tests/colours.test.js`.

**Interfaces:**
- `openDb(file: string) -> Database` — **first**, read-only inspection: if the file exists, has user tables and `user_version = 0`, throw `LegacySchemaError` before any pragma or write. Then apply pragmas and run migrations (ordered list, each in a transaction, `user_version` = migration count). Tables:
  - `boards(id TEXT PK, name TEXT, team_hash TEXT, facilitator_hash TEXT, facilitator_gen INTEGER DEFAULT 1, locked INTEGER DEFAULT 0, ever_had_item INTEGER DEFAULT 0, revision INTEGER DEFAULT 0, created_at INTEGER, expires_at INTEGER)`
  - `participants(id TEXT PK, board_id TEXT REFERENCES boards ON DELETE CASCADE, token_hash TEXT UNIQUE, name TEXT, colour TEXT, facilitator_gen INTEGER NULL, removed INTEGER DEFAULT 0, joined_at INTEGER)` — a participant is a facilitator only while `facilitator_gen = boards.facilitator_gen` (Stage 4 rotation: Regenerate moves only the requester to the new gen; Remove-facilitator moves all remaining facilitators).
  - `counters(day TEXT, name TEXT, value INTEGER, PRIMARY KEY(day, name))`
  - (Stage 2 adds `items`, `item_links`, `activity`.)
- `lib/boards.js` (all take `db` first):
  - `createBoard(db, { name, teamHash, facilitatorHash, now }) -> { id }` — `id` = 16 random bytes base64url; `expires_at = now + 14*24*3600*1000`.
  - `getBoard(db, id) -> row | null`
  - `addParticipant(db, { boardId, tokenHash, name, isFacilitator, now }) -> { id, colour }` — throws `BoardFullError` at 100 participants; sets `facilitator_gen` to the board's current gen when `isFacilitator`.
  - `promoteToFacilitator(db, participantId) -> void`
  - `isFacilitator(db, participantId) -> boolean` (re-read on every operation; never cached on a socket)
  - `sweepExpired(db, now) -> string[]` — deletes boards past `expires_at`, and boards with `ever_had_item = 0` older than 24 h; returns deleted ids.
  - `findParticipantByToken(db, boardId, tokenHash) -> row | null` (null when `removed`).
  - `listParticipants(db, boardId) -> [{ id, name, colour, isFacilitator }]` (excludes removed).
  - `scripts/db-maintenance.js` rewritten: `migrate`, `sweep`, `vacuum` against `WHITEBOARD_DB_PATH`.
  - `bumpCounter(db, name, day)`.
- `pickColour(usedColours: string[]) -> string` in `lib/colours.js` — 16-colour palette (builder picks, each ≥3:1 contrast with note text `#1f2433` checked by `lib/contrast.js`); returns the first unused, else the least used.

- [ ] **Step 1:** Tests in `tests/boards.test.js` (in-memory `:memory:` db): create → get round-trips name and `expires_at - created_at === 1209600000`; deleting a board cascades participants; `openDb` on a copy of an old `retros.db` throws `LegacySchemaError` and leaves the file byte-identical (compare SHA-256 before/after) with no `-wal`/`-shm` created; `sweepExpired` removes a board past `expires_at` and an empty board aged 24 h + 1 ms, keeps an empty board aged 23 h and a board with `ever_had_item = 1` aged 2 days; `findParticipantByToken` returns null for another board's id and for removed participants; 101st participant throws `BoardFullError`; `PRAGMA secure_delete` reads 1.
- [ ] **Step 2:** `tests/colours.test.js`: first 16 picks are distinct; 17th returns the least-used colour; every palette colour passes contrast ≥3 against `#1f2433`.
- [ ] **Step 3:** Run → FAIL. **Step 4:** Implement. **Step 5:** Run → PASS. **Step 6:** Commit `feat: whiteboard schema and board repository`.

### Task 4: Secrets and signed tokens

**Files:** Create `lib/secrets.js`; Test `tests/secrets.test.js`.

**Interfaces:**
- `newSecret() -> string` (32 bytes base64url, 43 chars)
- `hashSecret(secret: string) -> string` (SHA-256 hex)
- `matchesHash(secret: string, hash: string) -> boolean` (`crypto.timingSafeEqual` on equal-length buffers; false for wrong types/lengths)
- `signToken(key: Buffer, claims: { boardId, participantId, purpose, exp }) -> string` and `verifyToken(key, token, { purpose, now }) -> claims | null` — HMAC-SHA256, `base64url(json).base64url(mac)`. Used in Stage 5 for HTTP export/delete; built and tested now so the key config lands once.

- [ ] **Step 1:** Tests: `newSecret()` matches `/^[A-Za-z0-9_-]{43}$/` and 1000 calls are unique; `matchesHash` true for the right secret, false for wrong, `undefined`, `""`, and a 1000-char string; `verifyToken` null for tampered payload, tampered mac, wrong purpose, `exp < now`, and a token signed with another key.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. **Step 5:** Commit `feat: secrets and signed tokens`.

### Task 5: Board creation endpoint

**Files:** Create `lib/config.js`, `lib/rateLimit.js`, `lib/turnstile.js` (copy from `/var/www/scrumpoker/lib/turnstile.js`, default hostname `sprintretro.uk`), `schemas/boards.js`; Modify `lib/app.js`; Test `tests/create-board.test.js`, `tests/rate-limit.test.js`, `tests/turnstile.test.js` (adapted from Scrum Poker's).

**Interfaces:**
- `readConfig(env) -> { port, dbPath, publicOrigin, tokenKey: Buffer, turnstile: { siteKey, secret, expectedHostname } }` — fail-closed in production (see Global Constraints).
- `createRateLimiter({ limit, windowMs, maxKeys = 10000, now }) -> { hit(key) -> boolean, prune(), size() }` — in-memory Map; `prune()` runs on an interval; when `size() === maxKeys` a **new** key is refused (`hit` returns false) while existing keys keep their counts.
- `clientAddress(req) -> string` in `lib/clientAddress.js` — the address rule in Global Constraints.
- `createApp({ logger, db, config, verifyTurnstile, rateLimiter })`.
- `POST /api/boards` body `{ boardName, yourName, turnstileToken }` (zod, `.strict()`, trimmed) → `201 { boardId, teamSecret, facilitatorSecret, participantToken }`. Creates the board and the facilitator participant in one transaction, bumps `boards_created`. Errors: 400 validation, 403 Turnstile rejected, 503 Turnstile unavailable, 429 rate-limited — bodies `{ error: "<code>" }` only.
- `GET /api/config` → `{ turnstileSiteKey }`.
- CSP gains `https://challenges.cloudflare.com` in `script-src` and `frame-src` (as Scrum Poker's `lib/httpApp.js:10`). `app.set("trust proxy", "loopback")`.
- Responses for `/api/*` send `Cache-Control: no-store`.

- [ ] **Step 1:** Tests (supertest, stub verifier): valid body → 201 with three 43-char secrets, db holds only their hashes (assert no secret string appears in any row); extra key → 400; 61-char board name → 400; `"   "` name → 400; verifier `rejected` → 403 and nothing written; `unavailable` → 503; 11th request from one address in an hour → 429; a non-loopback peer sending `X-Real-IP` is limited by its socket address; limiter at `maxKeys` refuses a new key and still refuses the 11th hit of an existing key; `readConfig` with `NODE_ENV=production` and no `RETRO_TOKEN_KEY` throws; response has `Cache-Control: no-store`; logger output (capture stream) contains neither names nor secrets.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. **Step 5:** Commit `feat: board creation with Turnstile and rate limit`.

### Task 6: WebSocket hello, join and presence

**Files:** Create `lib/ws/server.js`, `lib/ws/hello.js`, `lib/ws/presence.js`, `schemas/ws.js`; Modify `server.js`; Test `tests/ws-hello.test.js`, `tests/ws-limits.test.js`.

**Interfaces:**
- `attachWs(httpServer, { db, logger, config, now }) -> { close() }` — path `/ws`; rejects upgrade unless `Origin` exactly equals `config.publicOrigin` (scheme, host, port; missing/malformed refused); `maxPayload: 16384`; hello timeout, socket caps and message rate from Global Constraints; starts the 15-minute `sweepExpired` timer and runs it once at startup, closing sockets of removed boards with `error: "expired"`.
- Client → server first message must be `hello` (zod discriminated union, `.strict()`):
  - `{ type: "hello", boardId, participantToken }` — rejoin
  - `{ type: "hello", boardId, teamSecret, name }` — join as member
  - `{ type: "hello", boardId, facilitatorSecret, name?, participantToken? }` — facilitator. Token present and valid for this board → promote that participant. Token absent → create a new facilitator participant (`name` required).
  - **Any supplied token that is invalid, removed or for another board → `invalid`, whatever else the message holds. It never creates an identity.**
- Server → client: `{ type: "welcome", participantId, participantToken?, board: { id, name, expiresAt, locked }, team: [...] }` (`participantToken` only when newly issued); `{ type: "team", team: [...] }` broadcast on every join/leave; `{ type: "error", code }` then close for: `invalid` (any secret/token mismatch, wrong board — one code for all), `expired`, `locked`, `full`, `bad_message`.
- Team entries: `{ id, name, colour, isFacilitator, online }`. `online` = participant has ≥1 open socket. 4th socket for one participant → `error: "too_many_sockets"`.
- A locked board refuses team-secret joins and token-only rejoins of non-facilitators with `locked`; a token-only rejoin is admitted for a current-gen facilitator; the facilitator secret always works (spec: facilitator link works on a locked board). Locking itself arrives in Stage 4; Stage 1 tests set `locked=1` directly.
- Any message before `hello`, non-JSON, unknown type or extra key → `bad_message` and close. Server stays up.
- After `welcome`, the socket keeps `{ boardId, participantId, isFacilitator }` server-side; later stages route messages through this.

- [ ] **Step 1:** Tests (real `http.Server` on port 0, `ws` client): team-secret join → welcome with token + team of 2; rejoin with that token → same `participantId` and colour, no new token; facilitator secret on the team-secret field → `invalid`; another board's token → `invalid`; board with `expires_at` past → `expired`; second tab of same participant then closing one → team still shows `online: true`; closing both → `online: false` broadcast; message before hello → `bad_message`; 17 KB message → socket closed, server still answers a fresh hello; `Origin: https://evil.example` → upgrade refused; 31st concurrently connected participant → `full`; supplied invalid token + valid facilitator secret → `invalid` and no participant created; a second open socket of a participant sees `isFacilitator: true` in `team` after promotion via another socket; Origin missing / `http://` instead of `https://` / wrong port → refused; no hello within 5 s → closed; 21st unauthenticated socket from one address → refused; 60 messages in one second → closed; board swept while a socket is open → that socket receives `expired` and closes; `locked=1` refuses a team-secret join but admits the facilitator secret.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. **Step 5:** Commit `feat: ws hello, join and team presence`.

### Task 7: Splash, join and board shell pages

**Files:** Create `public/index.html`, `public/board.html`, `public/js/splash.js`, `public/js/session.js`, `public/js/board-shell.js`, `public/css/board.css`; Modify `lib/app.js` (routes `GET /` → `index.html`, `GET /b/:boardId` → `board.html`); Test `tests/e2e/board-join.spec.js`, update `playwright.config.js`.

**Interfaces:**
- `session.js`: `readAndStripFragment() -> { teamSecret?, facilitatorSecret? }` — reads `location.hash` and calls `history.replaceState` with the path only, **synchronously, before any prompt or network call**; `loadToken/saveToken/clearToken(boardId)`; `loadFacil/saveFacil/clearFacil(boardId)`; `purgeExpired(now)` run on every page load. Facilitator shell shows **Invite** (copies team link) and **Copy facilitator link** from `retro.facil.<id>`.
- Splash: suite-themed form (board name, your name, Turnstile widget) → `POST /api/boards` → save `retro.token.<id>` and `retro.facil.<id>` → a success panel shows **both links** (team link with Copy; facilitator link with Copy and "keep this private") and an **Open board** button to `/b/<id>` (no fragment). The splash also lists "Your boards" from `retro.facil.*` / `retro.token.*` entries (name + Open) so a reload never loses the board.
- Board shell: on load `readAndStripFragment()` + stored credentials → if a name is needed show a name prompt → `hello` → on `welcome` save token, strip fragment, render banner (board name, "Deleted automatically on <date>") and Team panel (name, colour dot, "(You)", "Facilitator"/"Team Member", offline greyed). All user text via `textContent`. Errors render a friendly page per code ("This link isn't valid", "This board has expired", "This board is locked", "This board is full").
- Board area is an empty placeholder in this stage (Konva arrives in Stage 3).
- Playwright env uses Cloudflare test keys exactly as Scrum Poker's `playwright.config.js:21-23`, a temp `RETRO_DB_PATH`, and a fixed test `RETRO_TOKEN_KEY`.

- [ ] **Step 1:** e2e `board-join.spec.js`: create board as "David" → splash shows both links before navigating; reloading the splash lists the board under "Your boards"; opening the board → address bar has no `#`; a garbled team link → "This link isn't valid" **and** the address bar has no `#`; the facilitator link opened in a fresh context shows Invite, whose copied link lets a third context join; second browser context opens the team link, enters "Alex" → both pages list David (Facilitator) and Alex with different colour dots; Alex reloads → still Alex, no name prompt; board named `<img src=x onerror=window.pwned=1>` shows that literal text and `window.pwned` is undefined; a garbled team link shows "This link isn't valid".
- [ ] **Step 2:** Run `npm run test:e2e` → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: splash, join and board shell`.

### Task 8: Deploy files and stage close

**Files:** Modify `deploy/systemd/retrospective.service` (no HUB vars; `EnvironmentFile` pointing at the server's env path; `ReadWritePaths=/var/lib/retrospective/` — the directory, for SQLite's `-wal`/`-shm`; `WHITEBOARD_DB_PATH=/var/lib/retrospective/whiteboard.db`), `deploy/nginx/retrospective.conf` (ws upgrade on `/ws`), `.env.example` (`RETRO_TOKEN_KEY`, `TURNSTILE_*`, `RETRO_DB_PATH`, `PORT`), `docs/deployment.md` (remove suite-login steps; note `retro-ws.service` is obsolete), `README.md` (what the app is now, how to run), `docs/session-log.md`.

- [ ] **Step 1:** Update the files. Run `npm run verify` and `npm run test:e2e` → PASS; `npm audit --omit=dev` → 0 high/critical; `node scripts/db-maintenance.js migrate`, `sweep` and `vacuum` against a temp db → exit 0. Old `retros.db` backup, 30-day retention and destruction is a Stage 5 cutover item.
- [ ] **Step 2:** Commit `chore: deploy files and docs for whiteboard stage 1`.
- [ ] **Step 3:** TagTeam `debate_open` — topic "Code review and security audit: Stage 1 foundation", commit range from the stage's first commit to HEAD, files touched, purpose; ask for correctness, auth and access control, input handling, injection, secrets, error paths. Fix or rebut every defect named.
- [ ] **Step 4:** Open the Stage 1 PR.

# Retrospective Whiteboard

A realtime retrospective whiteboard. There are no accounts: anyone can create a
board from the splash page (protected by Cloudflare Turnstile) and share a team
link. The creator also gets a facilitator link, which carries full control.
Boards expire 14 days after creation.

Stage 1 (foundation) provides board creation, the join flow, team presence over
WebSocket, and the board shell. Notes, voting, timer and actions arrive in later
stages.

## Design

This app uses the shared `theme-core` design system. The canonical source
lives in `/var/www/signal`. To update the theme here after a change in
Signal:

    ./scripts/sync-theme.sh /var/www/signal
    git add public/css/theme-core.css public/illos/theme-illos.svg public/fonts
    git commit -m "Sync theme-core from Signal"

## Tech Stack

- Node.js 20 + Express 4
- WebSocket (`ws`) at `/ws`, in the same process
- SQLite (`better-sqlite3`), WAL mode, `secure_delete` on
- Vanilla HTML/CSS/JS

## Run Locally

```bash
npm install
cp .env.example .env
npm start
```

Open `http://localhost:3001`.

Environment variables (see `.env.example`):

| Variable                      | Purpose                                                              |
| ----------------------------- | -------------------------------------------------------------------- |
| `PORT`                        | Listen port (default 3001)                                           |
| `PUBLIC_ORIGIN`               | Public origin of the app, required                                   |
| `RETRO_TOKEN_KEY`             | 64 hex characters, required: `openssl rand -hex 32`                  |
| `TURNSTILE_SITE_KEY`          | Turnstile site key, required (Cloudflare test keys work locally)     |
| `TURNSTILE_SECRET_KEY`        | Turnstile secret, required                                           |
| `TURNSTILE_EXPECTED_HOSTNAME` | Hostname Turnstile must report (`example.com` with the test keys)    |
| `CREATE_LIMIT_PER_HOUR`       | Board creations per address per hour (default 10)                    |
| `WHITEBOARD_DB_PATH`          | SQLite file (default `data/whiteboard.db`)                           |
| `RETRO_ENV_FILE`              | Path of the env file to load (default `~/.config/retrospective/.env` if present, else `.env`) |

## Checks

- `npm test` runs the unit and integration tests.
- `npm run verify` runs eslint, prettier, tests with 80% coverage, and the duplication gate.
- `npm run test:e2e` runs the Playwright browser tests.

## Routes

- `/` splash, create a board
- `/b/:boardId` board shell (secrets live in the URL fragment)
- `/api/boards` create a board
- `/api/config` public client config
- `/health` health check
- `/ws` WebSocket

## Database Maintenance

```bash
node scripts/db-maintenance.js migrate
node scripts/db-maintenance.js sweep
node scripts/db-maintenance.js vacuum
```

Set `WHITEBOARD_DB_PATH` to target a specific file.

## Deployment

See `docs/deployment.md` for the systemd unit, Nginx config, and backup policy.

## Session Log

Review `docs/session-log.md` at the start of each session for recent decisions,
verification, and next-step options.

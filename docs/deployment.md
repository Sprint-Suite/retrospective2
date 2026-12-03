# Deployment Guide

This guide covers a simple production deployment for the Retrospective app on a Linux server using Node.js, SQLite, `systemd`, and Nginx.

## Readiness Checklist

- Merge the accepted feature branch into `main`.
- Create the production env file from `.env.example` (never commit it).
- Generate `RETRO_TOKEN_KEY` with `openssl rand -hex 32` and keep it private.
- Set `PUBLIC_ORIGIN` to the final HTTPS origin and the real `TURNSTILE_*` site key, secret and expected hostname.
- Store the database under `/var/lib/retrospective/`, outside the Git checkout.
- Run the app under `systemd` with the unit in `deploy/systemd/`.
- Put Nginx in front of the Node process with HTTPS and WebSocket proxying on `/ws`.
- Block direct public access to the Node port at the firewall.
- Do not add board data to routine backups (see Backups).
- Smoke-test the live domain before sharing it with users.

The app has no accounts and no suite login. Boards are reached through secret links.

## Server Setup

Install Node.js 20, Git, and Nginx on the live server:

```bash
node --version
npm --version
git --version
nginx -v
```

Create a dedicated service user:

```bash
sudo useradd --system --home /var/www/retrospective --shell /usr/sbin/nologin retrospective
```

Clone the repository into the live directory:

```bash
sudo mkdir -p /var/www/retrospective
sudo chown "$USER":"$USER" /var/www/retrospective
git clone git@github.com:OWNER/REPOSITORY.git /var/www/retrospective
cd /var/www/retrospective
git checkout main
npm ci --omit=dev
```

Create the database directory. The service needs the whole directory writable because SQLite writes `-wal` and `-shm` files beside the database:

```bash
sudo mkdir -p /var/lib/retrospective
sudo chown retrospective:retrospective /var/lib/retrospective
```

Create the environment file:

```bash
cp .env.example .env
sudo chown root:retrospective .env
sudo chmod 640 .env
```

Generate the token key and put it in the env file as `RETRO_TOKEN_KEY`:

```bash
openssl rand -hex 32
```

Edit the env file and set the live values:

```env
NODE_ENV=production
PORT=3001
PUBLIC_ORIGIN=https://retro.example.com
RETRO_TOKEN_KEY=<64-hex-characters>
TURNSTILE_SITE_KEY=<site-key>
TURNSTILE_SECRET_KEY=<secret-key>
TURNSTILE_EXPECTED_HOSTNAME=retro.example.com
WHITEBOARD_DB_PATH=/var/lib/retrospective/whiteboard.db
```

With `NODE_ENV=production` the app refuses to start if `RETRO_TOKEN_KEY`, `TURNSTILE_*` or `PUBLIC_ORIGIN` is missing. `WHITEBOARD_DB_PATH` is set both here and in the unit, so the service and the maintenance commands open the same file; without it both fall back to `data/whiteboard.db` inside the checkout. The old `retros.db` is not read or written by this app.

The app creates and migrates the database itself when it starts.

## Database Maintenance

Run maintenance as the service user with the env file loaded, so the command opens the same file with the same ownership as the service:

```bash
sudo -u retrospective bash -c 'cd /var/www/retrospective && set -a && . ./.env && set +a && node scripts/db-maintenance.js sweep'
```

`sweep` removes expired boards and `vacuum` compacts the file.

## Unclassified Database

The app opens a database file only if its header carries the whiteboard `application_id` (`0x57425244`, "WBRD"), or if the file does not exist yet. Anything else (the old `retros.db`, another SQLite file, a pre-merge development database, or a database that crashed during its very first start before its first checkpoint) is refused with `LegacySchemaError`, and the app does not modify it.

To recover, inspect a **copy**, never the original:

```bash
cp /var/lib/retrospective/whiteboard.db /tmp/whiteboard-inspect.db
sqlite3 /tmp/whiteboard-inspect.db 'PRAGMA application_id;'
```

Then **move** the database and its `-wal` and `-shm` files aside together (never delete them), and restart the service, which creates a fresh database:

```bash
sudo mkdir /var/lib/retrospective/unclassified
sudo mv /var/lib/retrospective/whiteboard.db* /var/lib/retrospective/unclassified/
```

`CheckpointIncompleteError` at startup means another process (for example a `sqlite3` shell or a maintenance command) holds the database open. Close it and restart the service.

## Obsolete Services

`retro-ws.service` (the separate WebSocket process) is obsolete: WebSocket now runs inside the main process at `/ws`. If it is installed, disable it:

```bash
sudo systemctl disable --now retro-ws
```

## Process Manager

Use the example service in `deploy/systemd/retrospective.service` as a starting point.

The production env file is intentionally `/var/www/retrospective/.env` (mode 640, owner `root:retrospective`). systemd reads it through `EnvironmentFile`, and `server.js` falls back to the same path.

Before installing the service, confirm the Node path:

```bash
which node
```

If it is not `/usr/bin/node`, update `ExecStart` in the service file.

Install it:

```bash
sudo cp deploy/systemd/retrospective.service /etc/systemd/system/retrospective.service
sudo systemctl daemon-reload
sudo systemctl enable retrospective
sudo systemctl start retrospective
sudo systemctl status retrospective
```

Check the local health endpoint:

```bash
curl http://127.0.0.1:3001/health
```

Expected response:

```json
{"ok":true}
```

## Reverse Proxy

Use the example in `deploy/nginx/retrospective.conf` as a starting point.

Install it:

```bash
sudo cp deploy/nginx/retrospective.conf /etc/nginx/sites-available/retrospective
sudo ln -s /etc/nginx/sites-available/retrospective /etc/nginx/sites-enabled/retrospective
sudo nginx -t
sudo systemctl reload nginx
```

The `/ws` location must forward the WebSocket upgrade headers; without them the board loads but never goes live. Nginx must also set `X-Real-IP $remote_addr`: the app trusts `X-Real-IP` only when the connection comes from loopback and never reads `X-Forwarded-For`.

## HTTPS

Use a valid TLS certificate before setting `PUBLIC_ORIGIN` to the final domain. With Certbot, the command usually looks like:

```bash
sudo certbot --nginx -d retro.example.com
```

After HTTPS is active, confirm:

```bash
curl https://retro.example.com/health
```

## Backups

Board data is excluded from routine backups: boards are short-lived (14 days) and a backup would outlive the deletion promised to users. Do not schedule `.backup` copies of `whiteboard.db`, and exclude `/var/lib/retrospective/` from file-level backups.

The old `retros.db` is not used by this app. Backing it up once, keeping it for 30 days and then destroying it is a Stage 5 cutover item.

## Smoke Test

After deployment, test on the live domain:

- `curl https://retro.example.com/health` returns `{"ok":true}`.
- Create a board from the splash page (Turnstile passes) and note the team and facilitator links.
- Open the team link in a second browser, join with a name, and confirm both appear in presence.
- Restart the service and confirm the board is still there.

## Release Updates

For later releases:

```bash
cd /var/www/retrospective
git fetch origin
git checkout main
git pull --ff-only
npm ci --omit=dev
sudo systemctl restart retrospective
curl http://127.0.0.1:3001/health
```

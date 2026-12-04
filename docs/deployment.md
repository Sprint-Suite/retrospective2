# Deployment Guide

This guide covers a simple production deployment for the Retrospective app on a Linux server using Node.js, SQLite, `systemd`, and Apache.

## Readiness Checklist

- Merge the accepted feature branch into `main`.
- Create the production env file from `.env.example` (never commit it).
- Set `PUBLIC_ORIGIN` to the final HTTPS origin and the real `TURNSTILE_*` site key, secret and expected hostname.
- Store the database under `/var/lib/retrospective/`, outside the Git checkout.
- Run the app under `systemd` with the unit in `deploy/systemd/`.
- Put Apache in front of the Node process with HTTPS and WebSocket proxying.
- Block direct public access to the Node port at the firewall.
- Do not add board data to routine backups (see Backups).
- Smoke-test the live domain before sharing it with users.

The app has no accounts and no suite login. Boards are reached through secret links.

## Server Setup

Install Node.js 20, Git, and Apache on the live server:

```bash
node --version
npm --version
git --version
apache2 -v
```

Create a dedicated service user:

```bash
sudo useradd --system --home /var/www/retrospective --shell /usr/sbin/nologin retrospective
```

Clone the repository into the live directory:

```bash
sudo mkdir -p /var/www/retrospective
sudo chown "$USER":"$USER" /var/www/retrospective
git clone https://github.com/Sprint-Suite/retrospective2.git /var/www/retrospective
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

Edit the env file and set the live values. Keep every value plain: no quotes, no `$`, no spaces. systemd `EnvironmentFile` and bash parse quotes and `$` differently, so a value that works in one breaks in the other.

```env
NODE_ENV=production
PORT=3001
PUBLIC_ORIGIN=https://sprintretro.uk
TURNSTILE_SITE_KEY=<site-key>
TURNSTILE_SECRET_KEY=<secret-key>
TURNSTILE_EXPECTED_HOSTNAME=sprintretro.uk
WHITEBOARD_DB_PATH=/var/lib/retrospective/whiteboard.db
```

With `NODE_ENV=production` the app refuses to start if `TURNSTILE_*` or `PUBLIC_ORIGIN` is missing. `WHITEBOARD_DB_PATH` is set both here and in the unit, so the service and the maintenance commands open the same file; without it both fall back to `data/whiteboard.db` inside the checkout. The old `retros.db` is not read or written by this app.

The app creates and migrates the database itself when it starts.

## Database Maintenance

Run maintenance from the app directory as the service user, passing the database path on the command line (never source `.env`, whose parsing differs from systemd's):

```bash
cd /var/www/retrospective
sudo -u retrospective env WHITEBOARD_DB_PATH=/var/lib/retrospective/whiteboard.db node scripts/db-maintenance.js sweep
```

Commands are `migrate`, `sweep`, `vacuum` and `counters`. Maintenance tolerates the running service holding the database.

`sweep` removes expired boards, `vacuum` compacts the file and `counters` prints the daily usage counts.

## Unclassified Database

The app opens a database file only if its header carries the whiteboard `application_id` (`0x57425244`, "WBRD"), or if the file does not exist yet. Anything else (the old app's `retros.db`, another SQLite file, a pre-merge development database, or a database that crashed during its very first start before its first checkpoint) is refused with `LegacySchemaError`, and the app does not modify it.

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
curl -s -w '\n' http://127.0.0.1:3001/health
```

Expected response:

```json
{"ok":true}
```

## Reverse Proxy

The box runs Apache. `deploy/apache/sprintretro.uk-le-ssl.conf` is the HTTPS virtual host as it runs there, without the TLS lines certbot owns. Enable the modules it needs:

```bash
sudo a2enmod proxy proxy_http proxy_wstunnel rewrite headers
```

The virtual host must pass WebSocket upgrades through, or the board loads but never goes live. It must set `X-Real-IP` to the visitor's address: the app trusts `X-Real-IP` only when the connection comes from loopback and never reads `X-Forwarded-For`, so without it every visitor shares one rate limit. It must redirect `www` to the apex, because WebSocket upgrades from any origin other than `PUBLIC_ORIGIN` are refused.

After any edit, test before reloading:

```bash
sudo apache2ctl configtest
sudo systemctl reload apache2
```

## HTTPS

certbot manages the certificate, the TLS lines in the HTTPS virtual host, and the port-80 host that redirects to HTTPS. For a new box:

```bash
sudo certbot --apache -d sprintretro.uk -d www.sprintretro.uk
```

After HTTPS is active, confirm:

```bash
curl -s -w '\n' https://sprintretro.uk/health
```

## Backups

Board data is excluded from routine backups: boards are short-lived (14 days) and a backup would outlive the deletion promised to users. Do not schedule `.backup` copies of `whiteboard.db`, and exclude `/var/lib/retrospective/` from file-level backups.


## Smoke Test

After deployment, test on the live domain:

- `curl -s -w '\n' https://sprintretro.uk/health` returns `{"ok":true}`.
- Create a board from the splash page (Turnstile passes) and note the team and facilitator links.
- Open the team link in a second browser, join with a name, and confirm both appear in presence.
- Export the board (CSV, JSON, Copy for Confluence), then use Delete board… and confirm the link no longer opens the board.
- Restart the service and confirm a board is still there.

## Release Updates

For later releases:

```bash
cd /var/www/retrospective
git fetch origin
git checkout main
git pull --ff-only
npm ci --omit=dev
sudo systemctl restart retrospective
curl -s -w '\n' http://127.0.0.1:3001/health
```

## Cutover from the card app

Done on 2026-12-04. The old card app (`retrospective.service` on port 3001) was stopped and its unit replaced by the repo's unit of the same name; the new app uses `/var/lib/retrospective/whiteboard.db`. Apache's HTTPS host, `/etc/apache2/sites-enabled/sprintretro.uk-le-ssl.conf`, already proxied to port 3001; the cutover added the `X-Real-IP` header and the `www` redirect. Turnstile uses its own Cloudflare widget, "Sprintretro". The checkout's `origin` is `https://github.com/Sprint-Suite/retrospective2.git`.

The same day, at David's decision, every file of the old app's data was deleted from the box, with no rollback kept: `retros.db`, `retro-sessions.db` and their `-wal`, `-shm` and `.bak-preroomsharing` copies in `/var/lib/retrospective/`, `/var/www/backup/retros-pre-rotation.db`, and the cutover backup directory `/var/backups/retrospective-cutover-2026-12-04/` with the old `.env`. A disk-wide search afterwards found no copy. The box has no IONOS backup or logging package, so no copy exists off the box. Deleting files is not physical erasure and no claim of it is made.

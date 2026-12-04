# Deployment Guide

This guide covers a simple production deployment for the Retrospective app on a Linux server using Node.js, SQLite, `systemd`, and Nginx.

## Readiness Checklist

- Merge the accepted feature branch into `main`.
- Create the production env file from `.env.example` (never commit it).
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
sudo -u retrospective WHITEBOARD_DB_PATH=/var/lib/retrospective/whiteboard.db node scripts/db-maintenance.js sweep
```

Commands are `migrate`, `sweep`, `vacuum` and `counters`. Maintenance tolerates the running service holding the database.

`sweep` removes expired boards, `vacuum` compacts the file and `counters` prints the daily usage counts.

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

Use the example in `deploy/nginx/retrospective.conf` as a starting point. It serves `sprintretro.uk` and `www.sprintretro.uk` on port 80 only; certbot adds the TLS lines and the HTTP-to-HTTPS redirect on the box.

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
sudo certbot --nginx -d sprintretro.uk -d www.sprintretro.uk
```

After HTTPS is active, confirm:

```bash
curl https://sprintretro.uk/health
```

## Backups

Board data is excluded from routine backups: boards are short-lived (14 days) and a backup would outlive the deletion promised to users. Do not schedule `.backup` copies of `whiteboard.db`, and exclude `/var/lib/retrospective/` from file-level backups.

The old `retros.db` is not used by this app. The cutover below backs it up once, keeps it for 30 days and then removes it.

## Smoke Test

After deployment, test on the live domain:

- `curl https://sprintretro.uk/health` returns `{"ok":true}`.
- Create a board from the splash page (Turnstile passes) and note the team and facilitator links.
- Open the team link in a second browser, join with a name, and confirm both appear in presence.
- Export the board (CSV, JSON, Copy for Confluence), then use Delete now and confirm the link no longer opens the board.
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
curl http://127.0.0.1:3001/health
```

## Cutover from the card app

The box runs the old card app. Its unit names and database path are not assumed: step 1 finds them. Work in one `ssh ionos` session so the shell variables survive; if the session drops, redo the variable lines. Run one command at a time and read each result before the next. Do not start until the new code is merged to `main`.

**1. Find every writer.** List the old units, then the old database and anything holding it:

```bash
OLD_UNITS=$(systemctl list-units 'retro*' --all --plain --no-legend | awk '{print $1}' | grep '\.service$'); echo "$OLD_UNITS"
```

```bash
OLD_DB=$(sudo find /var/www /var/lib /opt /srv -name 'retros.db' 2>/dev/null); echo "$OLD_DB"
```

`OLD_DB` must be exactly one path. If it is empty or several, read the units (`systemctl cat $OLD_UNITS`) to find the real one and set `OLD_DB` from that output before going on. Then see who holds it:

```bash
sudo fuser -v "$OLD_DB" "$OLD_DB-wal" "$OLD_DB-shm"
```

**2. Stop and disable each writer, then confirm nothing holds the files.**

```bash
sudo systemctl disable --now $OLD_UNITS
```

```bash
sudo fuser -v "$OLD_DB" "$OLD_DB-wal" "$OLD_DB-shm"
```

The second command must report no process. If one is listed, find and stop it before continuing.

**3. Create the backup directory.** It is root-owned, mode 700, and its files are mode 600. The removal date is cutover plus 30 days.

```bash
BK=/var/backups/retrospective-cutover-$(date +%F); sudo install -d -m 700 -o root -g root "$BK"
```

```bash
date -d '+30 days' +%F | sudo tee "$BK/REMOVE-AFTER"
```

```bash
echo "$OLD_DB" | sudo tee "$BK/old-db-path"
```

**4. Record the old commit and copy the old unit files and env.**

```bash
OLD_COMMIT=$(git -C /var/www/retrospective rev-parse HEAD); echo "$OLD_COMMIT" | sudo tee "$BK/old-commit"
```

```bash
for u in $OLD_UNITS; do sudo cp "$(systemctl show -p FragmentPath --value $u)" "$BK/"; done; ls "$BK"
```

```bash
sudo cp /var/www/retrospective/.env "$BK/old.env"
```

Also copy the old nginx site file for sprintretro.uk into `$BK` (find it with `grep -l sprintretro /etc/nginx/sites-enabled/*` and copy the file it names; use `sudo cp -L`).

**5. Take a consistent snapshot and check it.** With the writers stopped:

```bash
sudo sqlite3 "$OLD_DB" ".backup $BK/retros.db"
```

If `sqlite3` is not installed, copy the main file with its `-wal` and `-shm` together instead (only after step 2): `sudo cp "$OLD_DB" "$OLD_DB-wal" "$OLD_DB-shm" "$BK/"` (skip a name that does not exist).

```bash
sudo sqlite3 "$BK/retros.db" 'PRAGMA integrity_check;'
```

It must print `ok`. Then lock the files down:

```bash
sudo chmod 600 "$BK"/*; sudo ls -l "$BK"
```

**6. Pull the new code.** Check the remote first; it must be `https://github.com/Sprint-Suite/retrospective2.git`:

```bash
git -C /var/www/retrospective remote -v
```

If it differs: `git -C /var/www/retrospective remote set-url origin https://github.com/Sprint-Suite/retrospective2.git`. Then:

```bash
cd /var/www/retrospective && git fetch origin && git checkout main && git pull --ff-only
```

```bash
npm ci --omit=dev
```

Check the service user and database directory exist (see Server Setup if they do not):

```bash
id retrospective && ls -ld /var/lib/retrospective
```

**7. Write the new `.env`** from fresh values held in shell variables. Values are plain (see Server Setup). Enter the Turnstile keys without echo:

```bash
read -rp 'Turnstile site key: ' TS_SITE
```

```bash
read -rsp 'Turnstile secret key: ' TS_SECRET; echo
```

```bash
printf '%s\n' NODE_ENV=production PORT=3001 PUBLIC_ORIGIN=https://sprintretro.uk "TURNSTILE_SITE_KEY=$TS_SITE" "TURNSTILE_SECRET_KEY=$TS_SECRET" TURNSTILE_EXPECTED_HOSTNAME=sprintretro.uk WHITEBOARD_DB_PATH=/var/lib/retrospective/whiteboard.db | sudo tee /var/www/retrospective/.env >/dev/null
```

```bash
sudo chown root:retrospective /var/www/retrospective/.env; sudo chmod 640 /var/www/retrospective/.env; unset TS_SECRET
```

**8. Install the unit and start it.**

```bash
sudo cp /var/www/retrospective/deploy/systemd/retrospective.service /etc/systemd/system/retrospective.service
```

```bash
sudo systemctl daemon-reload; sudo systemctl enable --now retrospective
```

```bash
curl -s -w '\n' http://127.0.0.1:3001/health
```

It must print `{"ok":true}`. If not, read `sudo journalctl -u retrospective -n 50 --no-pager` and use Rollback.

**9. Point nginx at the new config.** Replace the existing sprintretro.uk site file (the one copied in step 4; call its path `SITE`) with the repo file, let certbot restore TLS and the redirect, then test and reload:

```bash
SITE=$(grep -l sprintretro /etc/nginx/sites-enabled/* | head -n 1); echo "$SITE"
```

```bash
sudo cp -L /var/www/retrospective/deploy/nginx/retrospective.conf "$SITE"
```

```bash
sudo certbot install --nginx --cert-name sprintretro.uk -d sprintretro.uk -d www.sprintretro.uk --redirect
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

**10. Smoke test on `https://sprintretro.uk`:** create a board, join from a second browser, add a note, export, then Delete now. Also confirm `http://sprintretro.uk` and `https://www.sprintretro.uk` land on the HTTPS apex.

### Rollback

Rollback uses the artefacts in `$BK`: the recorded commit (`old-commit`), the old unit files, the old nginx site file and the snapshot `retros.db`.

```bash
sudo systemctl disable --now retrospective
```

```bash
git -C /var/www/retrospective checkout "$(sudo cat $BK/old-commit)"
```

Restore the old nginx site file from `$BK` over `$SITE`, then `sudo nginx -t && sudo systemctl reload nginx`. Restore the old `.env` (`sudo cp "$BK/old.env" /var/www/retrospective/.env`), reinstall each old unit file from `$BK` into `/etc/systemd/system/`, and run `sudo systemctl daemon-reload`. Remove any stale `-wal` and `-shm` at the old path, then restore the snapshot:

```bash
sudo rm -f "$OLD_DB-wal" "$OLD_DB-shm"
```

```bash
sudo cp "$BK/retros.db" "$OLD_DB"
```

Restore the file's original owner and mode (`ls -l` shows them on the other files in that directory; use `chown`/`chmod` to match), then start the old units:

```bash
sudo systemctl enable --now $OLD_UNITS
```

Boards created in the new app stay in `/var/lib/retrospective/whiteboard.db` and are not carried back.

### Removal after 30 days

On or after the date in `$BK/REMOVE-AFTER`, delete the whole backup directory, the old database and its `-wal`/`-shm`, and any copy made during the cutover (for example in `/tmp` or a home directory):

```bash
BK=$(ls -d /var/backups/retrospective-cutover-*); echo "$BK"; OLD_DB=$(sudo cat "$BK/old-db-path"); echo "$OLD_DB"
```

```bash
sudo rm -rf "$BK" "$OLD_DB" "$OLD_DB-wal" "$OLD_DB-shm"
```

Record the removal date in `docs/session-log.md`. Deleting files is not physical erasure and no claim of it is made.

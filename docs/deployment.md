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
sudo -u retrospective env WHITEBOARD_DB_PATH=/var/lib/retrospective/whiteboard.db node scripts/db-maintenance.js sweep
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
curl -s -w '\n' http://127.0.0.1:3001/health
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
curl -s -w '\n' https://sprintretro.uk/health
```

## Backups

Board data is excluded from routine backups: boards are short-lived (14 days) and a backup would outlive the deletion promised to users. Do not schedule `.backup` copies of `whiteboard.db`, and exclude `/var/lib/retrospective/` from file-level backups.

The old `retros.db` is not used by this app. The cutover below backs it up once, keeps it for 30 days and then removes it.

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

The box runs the old card app. Its unit names, database path and nginx site are not assumed: step 1 finds them and later steps save them to the backup directory, so Rollback and Removal never depend on state that has changed.

**Outage window.** The old app is down from step 4 until step 8 passes. Choose a quiet time. Work in one `ssh ionos` session so shell variables survive; if the session drops, re-run the re-derive lines at the top of Rollback (they set `BK`, `OLD_UNITS`, `OLD_DB` and `SITE` from the backup directory) before continuing. Run one command at a time and read each result before the next. Do not start until the new code is merged to `main`.

**1. Find every writer, the database and the nginx site.** The old units, including timers. Loaded units and installed unit files are merged, so a disabled unit that is not loaded is found too:

```bash
OLD_UNITS=$({ systemctl list-units 'retro*' --all --plain --no-legend; systemctl list-unit-files 'retro*' --plain --no-legend; } | awk '{print $1}' | grep -E '\.(service|timer)$' | sort -u); echo "$OLD_UNITS"
```

Look for drop-ins and the old database path in the unit text:

```bash
systemctl cat $OLD_UNITS
```

```bash
OLD_DB=$(sudo find /var/www /var/lib /opt /srv -name 'retros.db' 2>/dev/null); echo "$OLD_DB"
```

`OLD_DB` must be exactly one path. If it is empty or several, use the unit text to find the real one and set `OLD_DB` from that output before going on. See who holds the database:

```bash
sudo fuser -v "$OLD_DB" "$OLD_DB-wal" "$OLD_DB-shm"
```

The nginx site must be exactly one file; halt if it prints none or several:

```bash
grep -ls 'server_name.*sprintretro' /etc/nginx/sites-enabled/*
```

```bash
SITE=$(grep -ls 'server_name.*sprintretro' /etc/nginx/sites-enabled/*); echo "$SITE"
```

`sqlite3` is needed for the snapshot. Install it now, before the outage, if it is missing:

```bash
command -v sqlite3 || sudo apt-get install -y sqlite3
```

**2. Create the backup directory.** It is root-owned, mode 700. Files the runbook writes into it are made mode 600 by name; saved unit files and drop-in directories keep their own owner and mode. The removal date is cutover plus 30 days.

```bash
BK=/var/backups/retrospective-cutover-$(date +%F); sudo install -d -m 700 -o root -g root "$BK"
```

```bash
date -d '+30 days' +%F | sudo tee "$BK/REMOVE-AFTER"
```

**3. Save everything Rollback and Removal need.** This runs before anything is stopped; nothing later depends on the old units still being listed.

```bash
echo "$OLD_UNITS" | sudo tee "$BK/old-units"
```

```bash
echo "$OLD_DB" | sudo tee "$BK/old-db-path"
```

```bash
echo "$SITE" | sudo tee "$BK/nginx-site-path"
```

```bash
sudo cp -L "$SITE" "$BK/nginx-site"
```

```bash
sudo stat -c '%U:%G' "$OLD_DB" | sudo tee "$BK/old-db-owner"
```

```bash
sudo stat -c '%a' "$OLD_DB" | sudo tee "$BK/old-db-mode"
```

```bash
sudo stat -c '%U:%G' /var/www/retrospective/.env | sudo tee "$BK/old-env-owner"
```

```bash
sudo stat -c '%a' /var/www/retrospective/.env | sudo tee "$BK/old-env-mode"
```

```bash
sudo cp /var/www/retrospective/.env "$BK/old.env"
```

```bash
sudo chmod 600 "$BK/old.env"
```

```bash
OLD_COMMIT=$(git -C /var/www/retrospective rev-parse HEAD); echo "$OLD_COMMIT" | sudo tee "$BK/old-commit"
```

```bash
git -C /var/www/retrospective status --porcelain | sudo tee "$BK/old-git-status"
```

```bash
git -C /var/www/retrospective diff | sudo tee "$BK/old-git.diff" >/dev/null
```

The `old-git-status` output above must be empty. If the old checkout has local changes, stop and decide what to do with them before step 6.

Record each unit's enablement and run state. Rollback restores exactly this:

```bash
for u in $OLD_UNITS; do echo "$u $(systemctl is-enabled "$u") $(systemctl is-active "$u")"; done | sudo tee "$BK/old-unit-state"
```

Every unit's second word must be exactly `enabled`, `disabled` or `static`, and its third exactly `active` or `inactive` (not `failed`, `activating`, `deactivating`, `reloading` or anything else). This must print nothing:

```bash
sudo awk '$2 !~ /^(enabled|disabled|static)$/ || $3 !~ /^(active|inactive)$/' "$BK/old-unit-state"
```

If it prints a line, stop. This unit's state isn't handled by this runbook; resolve it with David before cutover.

Copy the old unit files with their owner, mode and timestamps; a symlinked unit file is saved as its content (a unit that reports no path has nothing to copy):

```bash
for u in $OLD_UNITS; do f=$(systemctl show -p FragmentPath --value "$u"); if [ -n "$f" ]; then sudo cp -aL "$f" "$BK/$u"; fi; done
```

Check every unit that has a unit file now has a saved copy. This must print nothing; if it names a unit, stop and copy it before going on:

```bash
for u in $OLD_UNITS; do f=$(systemctl show -p FragmentPath --value "$u"); if [ -n "$f" ] && ! sudo test -e "$BK/$u"; then echo "MISSING $u"; fi; done
```

Lock down the recorded values:

```bash
sudo chmod 600 "$BK"/{REMOVE-AFTER,old-units,old-db-path,nginx-site-path,nginx-site,old-db-owner,old-db-mode}
```

```bash
sudo chmod 600 "$BK"/{old-env-owner,old-env-mode,old-commit,old-git-status,old-git.diff,old-unit-state}
```

```bash
sudo ls -l "$BK"
```

**4. Stop the units that were running and disable the ones that were enabled, then confirm nothing holds the files.** List the units recorded active (static ones included):

```bash
STOP=$(sudo awk '$3 == "active" {print $1}' "$BK/old-unit-state"); echo "$STOP"
```

If it printed any units, stop them:

```bash
sudo systemctl stop $STOP
```

List the units recorded enabled:

```bash
OFF=$(sudo awk '$2 == "enabled" {print $1}' "$BK/old-unit-state"); echo "$OFF"
```

If it printed any units, disable them:

```bash
sudo systemctl disable $OFF
```

```bash
sudo fuser -v "$OLD_DB" "$OLD_DB-wal" "$OLD_DB-shm"
```

The second command must report no process. If one is listed, find and stop it before continuing.

Move any drop-in directories aside into the backup, so they do not apply to the new unit:

```bash
for u in $OLD_UNITS; do if sudo test -d "/etc/systemd/system/$u.d"; then sudo mv "/etc/systemd/system/$u.d" "$BK/"; fi; done
```

**5. Take a consistent snapshot and check it.** If the session dropped, re-derive `BK` and `OLD_DB` first (see Rollback). The writers are stopped, so the snapshot is a single self-contained file:

```bash
sudo sqlite3 "$OLD_DB" ".backup $BK/retros.db"
```

```bash
sudo sqlite3 "$BK/retros.db" 'PRAGMA integrity_check;'
```

It must print `ok`. Then lock the snapshot down:

```bash
sudo chmod 600 "$BK/retros.db"
```

```bash
sudo ls -l "$BK"
```

**6. Pull the new code.** Check the remote; it must be `https://github.com/Sprint-Suite/retrospective2.git`:

```bash
git -C /var/www/retrospective remote -v
```

If it differs, fix it with `git -C /var/www/retrospective remote set-url origin https://github.com/Sprint-Suite/retrospective2.git`. Then, running as your login user:

```bash
cd /var/www/retrospective
```

```bash
git status --porcelain
```

That must print nothing. Then:

```bash
git fetch origin
```

```bash
git checkout main
```

```bash
git pull --ff-only
```

```bash
npm ci --omit=dev
```

Check the service user and database directory exist (see Server Setup if they do not):

```bash
id retrospective
```

```bash
ls -ld /var/lib/retrospective
```

**7. Write the new `.env`** from values held in shell variables. Values are plain (see Server Setup). First replace the file with an empty one that only root and the service can read, so no secret is ever written to a world-readable file:

```bash
sudo install -m 640 -o root -g retrospective /dev/null /var/www/retrospective/.env
```

Enter the Turnstile keys without echo:

```bash
read -rp 'Turnstile site key: ' TS_SITE
```

```bash
read -rsp 'Turnstile secret key: ' TS_SECRET; echo
```

```bash
printf '%s\n' NODE_ENV=production PORT=3001 PUBLIC_ORIGIN=https://sprintretro.uk TURNSTILE_EXPECTED_HOSTNAME=sprintretro.uk | sudo tee /var/www/retrospective/.env >/dev/null
```

```bash
printf '%s\n' "TURNSTILE_SITE_KEY=$TS_SITE" "TURNSTILE_SECRET_KEY=$TS_SECRET" WHITEBOARD_DB_PATH=/var/lib/retrospective/whiteboard.db | sudo tee -a /var/www/retrospective/.env >/dev/null
```

Check the owner and mode are still `root retrospective 640`:

```bash
sudo stat -c '%U %G %a' /var/www/retrospective/.env
```

```bash
unset TS_SECRET
```

**8. Install the unit and start it.**

```bash
sudo cp /var/www/retrospective/deploy/systemd/retrospective.service /etc/systemd/system/retrospective.service
```

```bash
sudo systemctl daemon-reload
```

```bash
sudo systemctl enable --now retrospective
```

```bash
curl -s -w '\n' http://127.0.0.1:3001/health
```

It must print `{"ok":true}`. If not, read `sudo journalctl -u retrospective -n 50 --no-pager` and use Rollback.

**9. Point nginx at the new app.** If the session dropped, re-derive `BK` and `SITE` first (see Rollback). The existing site file is managed by certbot and holds the TLS lines. Edit it in place; leave the TLS lines alone and do not run certbot. See whether the WebSocket `map` already exists anywhere:

```bash
grep -rn 'map .*connection_upgrade' /etc/nginx/sites-enabled/ /etc/nginx/conf.d/
```

Open the site file:

```bash
sudo nano "$SITE"
```

In the `server` block that serves `sprintretro.uk` on 443, remove the old app's other `location` blocks and make it match the repo reference `deploy/nginx/retrospective.conf`: a `location /ws` and a `location /`, both with `proxy_pass http://127.0.0.1:3001;` and these lines:

```nginx
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For "";
proxy_set_header X-Forwarded-Proto $scheme;
```

`/ws` additionally gets:

```nginx
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection $connection_upgrade;
proxy_read_timeout 3600;
```

Add the `map` block from the reference file above the `server` blocks only if the grep found no existing `connection_upgrade` map. Then test, and reload only if the test passes:

```bash
sudo nginx -t
```

If the test fails, put the old file back with `sudo cp "$BK/nginx-site" "$SITE"`, re-run `sudo nginx -t`, and fix the edit before trying again. Reload only after a passing test:

```bash
sudo systemctl reload nginx
```

**10. Smoke test on `https://sprintretro.uk`:** create a board, join from a second browser, add a note, export, then Delete board…. Confirm `http://sprintretro.uk` and `https://www.sprintretro.uk` both land on the HTTPS apex. `PUBLIC_ORIGIN` is the apex, so if `www` does not redirect, add `return 301 https://sprintretro.uk$request_uri;` in the `www` 443 server block, then repeat `sudo nginx -t` and the reload.

### Rollback

Rollback uses only what step 3 saved in the backup directory. Re-derive the variables first:

```bash
BK=$(ls -d /var/backups/retrospective-cutover-*); echo "$BK"
```

```bash
OLD_UNITS=$(sudo cat "$BK/old-units"); OLD_DB=$(sudo cat "$BK/old-db-path"); SITE=$(sudo cat "$BK/nginx-site-path"); echo "$OLD_UNITS $OLD_DB $SITE"
```

Stop the new app:

```bash
sudo systemctl disable --now retrospective
```

Restore nginx, test, then reload:

```bash
sudo cp "$BK/nginx-site" "$SITE"
```

```bash
sudo nginx -t
```

```bash
sudo systemctl reload nginx
```

Check out the old commit and reinstall its dependencies as your login user, as in step 6:

```bash
git -C /var/www/retrospective checkout "$(sudo cat "$BK/old-commit")"
```

```bash
cd /var/www/retrospective
```

```bash
npm ci --omit=dev
```

Restore the old `.env` with its original owner and mode:

```bash
sudo cp "$BK/old.env" /var/www/retrospective/.env
```

```bash
sudo chown "$(sudo cat "$BK/old-env-owner")" /var/www/retrospective/.env
```

```bash
sudo chmod "$(sudo cat "$BK/old-env-mode")" /var/www/retrospective/.env
```

Restore the saved unit files and drop-in directories with their owner and mode, then reload systemd:

```bash
for u in $OLD_UNITS; do if sudo test -e "$BK/$u"; then sudo cp -a "$BK/$u" /etc/systemd/system/; fi; done
```

```bash
for d in $(sudo find "$BK" -maxdepth 1 -name '*.d'); do t="/etc/systemd/system/$(basename "$d")"; sudo mkdir -p "$t"; sudo cp -a "$d/." "$t/"; done
```

```bash
sudo systemctl daemon-reload
```

Remove any stale `-wal` and `-shm`, restore the snapshot, and restore its owner and mode:

```bash
sudo rm -f "$OLD_DB-wal" "$OLD_DB-shm"
```

```bash
sudo cp "$BK/retros.db" "$OLD_DB"
```

```bash
sudo chown "$(sudo cat "$BK/old-db-owner")" "$OLD_DB"
```

```bash
sudo chmod "$(sudo cat "$BK/old-db-mode")" "$OLD_DB"
```

Re-enable only the units recorded enabled (units recorded disabled or static get no enablement change):

```bash
ON=$(sudo awk '$2 == "enabled" {print $1}' "$BK/old-unit-state"); echo "$ON"
```

If it printed any units, enable them:

```bash
sudo systemctl enable $ON
```

Start only the units recorded active: services first, then timers. The services:

```bash
START=$(sudo awk '$3 == "active" && $1 ~ /\.service$/ {print $1}' "$BK/old-unit-state"); echo "$START"
```

If it printed any units, start them:

```bash
sudo systemctl start $START
```

The timers:

```bash
TIMERS=$(sudo awk '$3 == "active" && $1 ~ /\.timer$/ {print $1}' "$BK/old-unit-state"); echo "$TIMERS"
```

If it printed any units, start them:

```bash
sudo systemctl start $TIMERS
```

Check each unit against the record. On every line the two pairs should match:

```bash
sudo cat "$BK/old-unit-state" | while read -r u e a; do echo "$u recorded: $e $a now: $(systemctl is-enabled "$u") $(systemctl is-active "$u")"; done
```

One mismatch is allowed: a unit recorded `inactive` that is now `active`, when it is listed in `Triggers=` of a timer just started above. List what each restored timer triggers:

```bash
for t in $TIMERS; do systemctl show -p Triggers "$t"; done
```

That listing shows the service is associated with a restored timer; it does not prove the timer is what started it. Any other mismatch: Stop: rollback state differs from the record; resolve it with David.

Boards created in the new app stay in `/var/lib/retrospective/whiteboard.db` and are not carried back.

### Removal after 30 days

Run this only if the cutover stood. After a rollback `$OLD_DB` is the live database and must not be deleted. Re-derive the variables:

```bash
BK=$(ls -d /var/backups/retrospective-cutover-*); echo "$BK"
```

```bash
OLD_DB=$(sudo cat "$BK/old-db-path"); sudo cat "$BK/REMOVE-AFTER"
```

Guard 1: the installed unit must be the repo's unit. This must print nothing:

```bash
sudo cmp /etc/systemd/system/retrospective.service /var/www/retrospective/deploy/systemd/retrospective.service
```

Guard 2: the checkout must be on new code. The two hashes must differ:

```bash
git -C /var/www/retrospective rev-parse HEAD
```

```bash
sudo cat "$BK/old-commit"
```

Guard 3: every old unit not named `retrospective.service` must report `disabled` or `static`, and `inactive`:

```bash
for u in $(sudo cat "$BK/old-units" | grep -v '^retrospective.service$'); do echo "$u $(systemctl is-enabled "$u") $(systemctl is-active "$u")"; done
```

Guard 4: the new app must answer:

```bash
curl -s -w '\n' http://127.0.0.1:3001/health
```

If any guard fails, stop and remove nothing. Otherwise, on or after the `REMOVE-AFTER` date, delete the whole backup directory, the original old database with its `-wal` and `-shm`, and any copy made during the cutover (for example in `/tmp` or a home directory):

```bash
sudo rm -rf "$BK" "$OLD_DB" "$OLD_DB-wal" "$OLD_DB-shm"
```

Record the removal date in `docs/session-log.md`. Deleting files is not physical erasure and no claim of it is made.

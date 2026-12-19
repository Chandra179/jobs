# Jobs on VPS SQLite

The existing Cloudflare Worker and D1 stay active until cutover. The VPS runs
the same TypeScript API, feed leases and search SQL using Node 24 and SQLite
FTS5. The edge Worker keeps the web assets and forwards only the three Jobs
GET endpoints. The local Go backend remains available for development.

Feed refreshes classify new and changed listings immediately. Historical market
repairs start at minute 06 UTC each hour. A full 100-row batch schedules another
batch on the next tick in the same process. After a restart, the next hourly
slot resumes from the stored classifications. The separate job analysis check
uses the analysis version index.

## Production image

GitHub Actions builds the Node API after CI passes, checks it against a
temporary SQLite database and publishes the commit tag to GHCR on main.
Log in as the deployment user with package read access using
`podman login --authfile ~/.config/containers/auth.json ghcr.io`.
The installer pulls the current commit, checks its revision label and
retains the running image for rollback. The service uses half a CPU and
512 MiB. Its persistent SQLite directory stays mounted across upgrades.
A failed readiness or authorization check restores the previous image
when available. Use schema-compatible releases for automatic rollback.
Run `sh deploy/compose/check-service` from the repository root to verify
the running origin.

## Check and prepare

Run from the Jobs repository root. Use Python 3 with SQLite FTS5, Node 24,
rootless Podman, user systemd with lingering, Caddy and the existing tunnel.

```sh
npm ci --prefix web
npm run build --prefix web
python3 deploy/test-import.py
node --test deploy/*.test.mjs
```

1. Install deploy/jobs.caddy in /etc/caddy/sites, validate the complete Caddyfile
   and reload Caddy. Route jobs-api.chan179.com through the existing tunnel to
   http://127.0.0.1:8080 with the original Host header. Bypass edge caching on
   this origin hostname. Keep port 8300 on loopback.
2. Create ~/.config/jobs and ~/.local/share/jobs with mode 0700. Store a random
   32-byte hex JOBS_ORIGIN_TOKEN in ~/.config/jobs/runtime.env (0600), along
   with JOBS_REFRESH=off and the existing JOOBLE_API_KEY and OPENWEBNINJA_API_KEY
   if enabled. Use the original secret store for vendor keys. Set the same
   JOBS_ORIGIN_TOKEN as a secret on the jobs Worker before switching.
   Keep the D1 export credential out of this file and the runtime container.
3. Wait for D1 read quota to be available. Suspend automatic Worker deploys
   during the switch. Keep the current D1 commit for rollback. Run Wrangler
   authenticated to the Jobs account. Build the frontend before deploying.

## Start fresh without D1

Use this path instead of the copy steps when preserving the historical listings
is unnecessary. It leaves the old database untouched. Run the preparation
checks, set JOBS_REFRESH=on in the private runtime file and run:

```sh
python3 deploy/init-sqlite.py "$HOME/.local/share/jobs/jobs.db"
deploy/compose/install-service
```

Initialization refuses to overwrite an existing database. On empty startup the
service tries public feeds in sequence until one provides active listings.
Scheduled refreshes fill the remaining sources. Keep optional vendor keys off
until the old scheduler stops, respecting vendor cooldowns. Verify authenticated
search, sources and insights, then follow the switch and backup steps below
starting at step 4. Replace the production build trigger's deployment command
with the Wrangler deploy command alone before deploying the edge configuration.

## Copy and switch

1. Run `node deploy/stage.mjs pause` then
   `npx wrangler deploy --config wrangler.staged.jsonc`. This keeps D1 reads
   available. Verify both cron triggers have cleared and outstanding writes
   have drained before copying. Allow for Cloudflare propagation.
2. In a shell with CLOUDFLARE_ACCOUNT_ID and a temporary D1 read token in
   CLOUDFLARE_API_TOKEN, run
   `python3 deploy/import-d1.py "$HOME/.local/share/jobs/jobs.db"`.
   Revoke the temporary token after use. The importer reads the six application
   tables in pages, rebuilds FTS5 via triggers and checks counts, integrity,
   foreign keys and feed state. It refuses to overwrite a file. If jobs or
   classifications are missing or queries fail, stop and restore the previous
   Worker before investigating. Keep the original D1 database.
3. Run `deploy/compose/install-service`. Verify /ready locally and a 403 for
   anonymous origin requests. With the bearer secret, compare sources, search
   totals, filtered search and historical insights with the current public API.
   Check memory under realistic load with `podman stats --no-stream jobs-api`.
4. Run `node deploy/stage.mjs vps`, inspect wrangler.staged.jsonc and deploy
   with `npx wrangler deploy --config wrangler.staged.jsonc`. Check the public
   site and API again. Promote the staged file to wrangler.jsonc in Git before
   resuming automatic deployments, and remove any D1 migration command from
   the Cloudflare build. Keep the old configuration in Git history.
5. Change JOBS_REFRESH to on and restart jobs-api.service with systemctl --user.
   Verify the next feed updates and check that D1 reads from Jobs have stopped.
   Monitor memory during the Stripe refresh. The 512 MiB container limit is
   provisional. The service only runs scheduled slots while online.
6. Schedule regular backups outside the mounted volume with
   `python3 deploy/backup.py "$HOME/.local/share/jobs/jobs.db" NEW_BACKUP_PATH`.
   Keep a separate off-host copy and test restores before retiring D1.

## Rollback

Stop VPS refreshes first. Back up SQLite. Restore the original Worker code,
D1 binding and both triggers from the pre-switch commit, then verify search
and feed leases. D1 is frozen at copy time. Reconcile newer SQLite history
before a delayed rollback and respect any outstanding vendor request limits.

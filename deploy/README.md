# Jobs on VPS SQLite

The VPS runs the TypeScript API, feed leases and search SQL using Node 24 and SQLite
FTS5. The Jobs web container serves React assets and forwards only the three Jobs
GET endpoints. The local Go backend remains available for development.

Feed refreshes classify new and changed listings immediately. Historical market
repairs start at minute 06 UTC each hour. A full 100-row batch schedules another
batch on the next tick in the same process. After a restart, the next hourly
slot resumes from the stored classifications. The separate job analysis check
uses the analysis version index.

## Production images

GitHub Actions builds the Node API and Caddy dashboard after CI passes, checks them against a
temporary SQLite database and publishes both commit tags to GHCR on main.
Log in as the deployment user with package read access using
`podman login --authfile ~/.config/containers/auth.json ghcr.io`.
The installer pulls both images, checks their revision labels and
retains the running images for rollback. The API uses half a CPU and
512 MiB. The dashboard uses a quarter CPU and 128 MiB. The API’s persistent SQLite directory stays mounted across upgrades.
A failed readiness or authorization check restores the previous images
when available. Use schema-compatible releases for automatic rollback.
Run `sh deploy/compose/check-service` from the repository root to verify
the running origin.

## Check and prepare

Run from the Jobs repository root. Use Python 3 with SQLite FTS5, Node 24,
rootless Podman, user systemd with lingering, and the existing tunnel.

```sh
npm ci --prefix web
npm run build --prefix web
python3 deploy/test-sqlite.py
node --test deploy/*.test.mjs
```

## SQLite and tunnel

Use `~/.config/jobs/runtime.env` (0600) for a random 32-byte hex
`JOBS_ORIGIN_TOKEN`, `JOBS_REFRESH=on`, and optional `JOOBLE_API_KEY`
and `OPENWEBNINJA_API_KEY`. Keep the parent directory private. Initialize
only on a new host. The initializer refuses to replace an existing file.

```sh
python3 deploy/init-sqlite.py "$HOME/.local/share/jobs/jobs.db"
deploy/compose/install-service
```

## Single-host cutover

The API listens on loopback port 8300 and the private Podman network.
Caddy listens on loopback port 3400 and sends only the three supported GET
routes to the API. The installer copies only the origin token into the web
container environment. Leave `VITE_API_BASE_URL` unset.

1. Confirm `refs/deploy/last-successful` matches main and run
   `sh deploy/compose/check-service` on the VPS.
2. Disconnect the old Jobs Workers Builds trigger. Detach the custom domain
   from the Worker and immediately publish `jobs.chan179.com` on the existing
   infra tunnel with service `http://127.0.0.1:3400`. Keep the Worker available
   until verification succeeds.
3. Run `python3 deploy/check-site.py --public` from an authorized client.
   Confirm the dashboard, SPA, icon, three API routes and blocked routes.
   If the checks fail, restore the previous domain mapping. After a successful
   check remove the old jobs Worker. Keep the shared tunnel.

## Backups

Run `python3 deploy/backup.py "$HOME/.local/share/jobs/jobs.db" NEW_BACKUP_PATH`
outside the mounted directory. Keep an off-host copy and test restores.
A new database starts collecting history from its first feed refresh.

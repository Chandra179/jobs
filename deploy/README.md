# Jobs on VPS SQLite

The VPS runs the TypeScript API, feed leases and search SQL using Node 24 and SQLite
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

Route `jobs-api.chan179.com` on the existing Cloudflare Tunnel directly to
`http://127.0.0.1:8300` with path `^/api/jobs/(search|insights|sources)$`.
Keep the service bound to loopback and disable caching on this hostname.
The website `jobs.chan179.com` stays on the jobs Worker.

## Publish the edge

Set the matching Worker secret from the VPS in an authenticated Wrangler
session. The command reads the value from the runtime file without printing it.

```sh
sed -n 's/^JOBS_ORIGIN_TOKEN=//p' "$HOME/.config/jobs/runtime.env" | npx --yes wrangler@4.170.0 secret put JOBS_ORIGIN_TOKEN --name jobs
```

Use `make web-install` and `make cf-deploy` in Workers Builds on main.
Replace any older deployment command. The preflight expects anonymous
origin access to return 403 and the secret to be configured. After publishing,
`node deploy/verify-edge.mjs public` checks the three public endpoints
and their VPS response marker. Only the VPS schedules imports.

## Backups

Run `python3 deploy/backup.py "$HOME/.local/share/jobs/jobs.db" NEW_BACKUP_PATH`
outside the mounted directory. Keep an off-host copy and test restores.
A new database starts collecting history from its first feed refresh.

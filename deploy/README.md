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

The frontend job packages the checked React build in Caddy while another
runner builds the Node API. The unprivileged build jobs export one-day
archives. The images job verifies SHA-256 checksums and revision labels
after frontend, Node, installer, workflow lint and both Go jobs pass.
Only a main push publishes both images. Deployment requires both uploads.

The Go lint/build and race jobs select a Go 1.27 patch on the runner.
They share a module cache and keep separate compiler caches for the race
and normal builds. Cache keys include the resolved toolchain, OS,
architecture and the hashes of go.mod and go.sum. To measure a warm run,
check both restore steps for hits and compare their durations with the
toolchain setup step. The job summary reports uncompressed sizes.
Bump only the affected cache key version when its contents need refreshing.
Module verification, lint and uncached race tests run even on cache hits.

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

## Posting insights

Choose a recent search and a date in Market insights to see the five daily
tabs. The period-wide skill ranking still reports mentions. The daily skill
table separates mentions from required and preferred qualifications. Each
skill or theme counts once per posting per group. Experience uses the
overall required minimum, with structured values taking precedence. Missing
minimums stay unknown. Education counts every degree level listed, so
alternatives can contribute to more than one row.

The Node API and Go processor share heading rules, weights and theme patterns.
The weights rank competing signals and do not represent probabilities. Bump
the version in server/internal/jobanalysis/rules.json when changing analysis
or theme definitions. With JOBS_REFRESH enabled, scheduled checks update
up to 100 saved postings at a time, including inactive listings. Historical
coverage can be partial until those checks finish.

### Review unmatched duties

Run the following read-only report with Node 24 against the VPS database
or a local copy. It also works inside the API image, where the default
path is /data/jobs.db.

```sh
node deploy/discover.mjs /path/to/jobs.db
```

The report samples up to 2,000 recent active postings at the current analysis
version. It counts postings with duties and tracked themes, then reports
unmatched sentences and ranks recurring two- to four-word phrases. Each
posting contributes up to 24 distinct phrases. Scores sum normalized term
frequencies weighted by smoothed inverse document frequency across postings
with duties. Only phrases occurring in at least two postings are eligible.
Use the example posting IDs to review candidates before editing
server/internal/processor/responsibility-themes.json. The report runs
separately from API requests and never changes production rules.

## Market intelligence

Open /intelligence or query the existing insights endpoint with
search_key=intelligence, role=Software%20Engineer and weeks=4, 8 or 12.
The VPS reads saved role classifications for dated postings, including
historical listings. The window ends yesterday UTC. Reports are cached
for up to five minutes, with at most twelve entries per SQLite connection.

Skill pairs count distinct postings mentioning both skills. The denominator
is postings mentioning the selected skill. Seniority uses explicit title
markers and excludes unknown or conflicting levels. Emerging skills rank
by first-to-last weekly change in posting share. Missing weeks have no
value. Duties compare shares among descriptions analyzed in each of two
equal windows. The history may be incomplete during backfills or early in
collection. Coverage measures the presence of extracted fields, not accuracy.

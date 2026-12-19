## Jobs

Jobs contains a Go API server and a React frontend.

### Backend

```bash
make run
```

The API listens on `http://localhost:8080`. Health, readiness, and Swagger are
available at `/health`, `/ready`, and `/swagger/index.html`.

The default SQLite file is `jobs.db` and the default Badger directory is
`jobs/`. Set `SQLITE_DSN` and `BADGER_DIR` to your existing storage paths
when starting the renamed server with existing data.

### Job search

`GET /jobs/search` returns jobs in a common format, with a `pagination` object
and the status of each source. For example:

```sh
curl 'http://localhost:8080/jobs/search?q=software+engineer&sort=relevance&page=1&page_size=20'
curl 'http://localhost:8080/jobs/search?source=himalayas&page=2'
curl 'http://localhost:8080/jobs/search?role=software+engineer&company=Stripe&posted_from=2026-12-01'
curl 'http://localhost:8080/jobs/search?q=software+engineer+3+years%2B'
curl 'http://localhost:8080/jobs/search?q=software+engineer&candidate_experience_months=48'
```

- `q` matches whole terms across the title, company, location, description, and
  other job fields. It recognizes aliases such as `Go` and `Golang`. URL-encode
  language punctuation when searching, for example `q=C%2B%2B` for `C++`.
- `sort=relevance` prioritizes a title phrase match, then title terms, then
  matches in the company, tags, and other job fields. Publication date breaks
  relevance ties. Keyword searches default to relevance; browsing defaults to
  `sort=newest`.
- `source` selects an enabled platform. Repeat it to search several, for example
  `source=himalayas&source=jobicy`. Omit it to search all platforms.
  `GET /jobs/sources` lists the enabled platform IDs and display names.
- `role` matches title words and uses the same aliases as `q`, including
  `SWE` for software engineer and `fullstack`, `full-stack`, and `full stack`.
- `company` matches a case-insensitive substring of the company name.
- `workplace_type` matches a known workplace type, one of `remote`, `hybrid`,
  or `onsite`. Jobs with an unknown workplace type are excluded when selected.
- `posted_from` and `posted_to` are inclusive UTC dates in `YYYY-MM-DD` format.
  Either bound can be omitted. Jobs with unknown publication dates are excluded
  when a date filter is supplied.
- `recency=24h`, `recency=week`, and `recency=month` filter by the latest
  publication, creation, or update timestamp supplied by the source. The
  24-hour window is rolling. The week starts Monday at 00:00 UTC, and the month
  starts on the first at 00:00 UTC. A recency filter uses that same timestamp
  to order equally relevant results and group recent-search insights.
- `candidate_experience_months` returns jobs with an overall required minimum
  at or below the candidate's experience. `min_required_experience_months`
  returns jobs with an overall required minimum at or above the supplied value.
  Both accept whole months from 0 to 1200. If both are supplied, the posting's
  minimum must fall between them.
- A trailing `4 exp` or `with 4 years of experience` in `q` sets a candidate
  experience filter of 48 months. `3 years+`, `3+ years`, or `at least 3 years`
  sets a minimum required experience filter of 36 months. URL-encode the
  literal plus as `%2B`. An explicit parameter overrides the same filter
  inferred from `q`. The response's `experience_filter` shows the applied
  month values.
- An experience filter excludes postings with an unknown overall minimum.
  Experience is read from structured data when available or inferred from
  English posting text. The job's `experience` field shows the available
  evidence, including ranges, preferred qualifications, and skill-specific
  requirements. Only the overall required minimum is used for filtering.
- All supplied filters are combined before sorting and pagination.
- `page` starts at 1. `page_size` defaults to 20 and accepts 1–100.
- Pagination applies to the cached vendor batches. It does not represent every
  posting available upstream. Hacker News and SmartRecruiters fetch detail
  for up to 10 postings per refresh.

The 20 public sources in the [client catalog](server/client/README.md) are enabled
by default. Employer-specific sources use these public boards:

| Source | Default board |
| --- | --- |
| Greenhouse | `stripe` |
| Lever | `palantir` |
| Ashby | `ashby` |
| SmartRecruiters | `BoschGroup` |
| Recruitee | `bunq` |
| Workable | `epignosis` |

Set `JOB_SOURCES` to a comma-separated list to replace the defaults. Use
`source:board` for employer-specific sources. For example,
`JOB_SOURCES=jobicy,himalayas,greenhouse:your-board` selects two job feeds and
one employer board. Check the [research on use and attribution](docs/job-platform-research.md)
before displaying source data. Keep the source and source listing URL with
each result. Use the supplied application link where available.

Set `JOOBLE_API_KEY` in the Go server's runtime environment to enable Jooble
Indonesia with the default sources. If `JOB_SOURCES` is set, include `jooble`
in that list. The app fetches one page of Indonesian software engineering jobs
per refresh. The daily insights command reads the same environment variables.

Each feed is refreshed on demand at most hourly, or every six hours for Remotive.
If one feed fails, the endpoint can still return jobs from the other feeds. Its
status is `stale` if it has cached data less than 24 hours old, or `unavailable`
otherwise. If no feed is available, the endpoint returns HTTP 502.

### Daily job insights

```sh
make migrate-up SQLITE_DSN=jobs.db
SQLITE_DSN=jobs.db go run ./server/cmd/job-insights
```

The command collects the configured job feeds, updates both insight scopes in SQLite, and prints the
saved rows. To refresh only one scope, pass `-search-key all` or `-search-key software-engineer`.
Each `job_insights_daily` row has one search key, a UTC posting
date (or `unknown`), and a JSON payload with counts and source excerpts.
Skills and responsibility themes each count at most once per posting ID. The
report covers listings observed in the configured feed batches. Previously
observed listings remain in the report as feeds roll over.

`GET /jobs/insights` reads saved daily summaries from the server's SQLite
database. Use the same `SQLITE_DSN` for the server and the refresh command.

```sh
curl 'http://localhost:8080/jobs/insights?search_key=software-engineer&posted_from=2026-12-08&posted_to=2026-12-09&page=1&page_size=30'
```

- `search_key` is required. `all` returns daily posting counts and per-role skill counts across the configured feeds.
  `software-engineer` also includes tracked skills and responsibilities for matching postings.
- `posted_from` and `posted_to` are optional inclusive UTC dates in
  `YYYY-MM-DD` format. The endpoint returns dated rows for trend charts.
- `page` starts at 1. `page_size` defaults to 30 and accepts 1–100.
  Pagination counts saved days within the requested range.
- `days` is ordered newest first. Each row contains `post_date`, the saved
  `payload`, and `updated_at`, the time its summary last changed. A range with
  no saved days returns an empty array.

### Frontend

Start the Go API and run Vite in a second terminal:

```bash
make run
```

```bash
make web-install
make web-dev
```

The frontend listens on `http://localhost:5173` and proxies `/api/*` to the Go
server. The API client can be pointed at another server with
`web/.env.local`:

```bash
VITE_API_BASE_URL=/api
```

Market insights shows up to 30 calendar days. In All jobs, each title matches the
first applicable role in `server/internal/processor/roles.json`. Unmatched titles
still count toward posting activity. Skill percentages use postings with analyzed
descriptions in the selected role. Run the daily
insights command above with the API's SQLite database to populate this view.

The All jobs and recent search API responses include `function_counts`, `industry_counts`
and `classified_posts` per UTC day. The chart displays daily totals. Pending is the difference between
`total_posts` and `classified_posts`. Unknown means the rules found insufficient
or conflicting evidence. Employer industry uses explicit employer fields, exact
company aliases, then employer descriptions. Job titles only determine job function.

Apply the new database migrations before deploying the updated code. For D1,
run `npx wrangler d1 migrations apply DB --remote` before deploying the Worker.
Each scheduled tick processes up to 100 historical listings, newest first,
including inactive listings. Each batch also rebuilds role and skill counts.
The Go server uses the SQLite migrations and daily refresh. Older Go observations
without original job documents remain pending until seen again.

Increment `version` in `server/internal/processor/market.json` whenever rules
change. For D1, check pending records and prioritize unmapped employers with
the following queries, replacing 1 with the current version.

```sql
SELECT count(*) AS pending FROM jobs j
LEFT JOIN job_classifications c ON c.job_id=j.id
WHERE c.job_id IS NULL OR c.mapping_version<1 OR c.input_hash<>j.input_hash;

SELECT i.name, count(*) AS postings FROM company_industries i
JOIN job_classifications c USING(company_id)
WHERE i.industry='Unknown' AND i.mapping_version=1 AND c.mapping_version=1
GROUP BY i.company_id ORDER BY postings DESC LIMIT 25;
```

Browse jobs loads paginated search results. Saved jobs are stored in the
current browser.

Job details group source quotes into duties, required qualifications, and
preferred qualifications. Search results expose these groups in the
`analysis` object. The Worker analyzes new listings during ingestion and
reprocesses up to 100 stored listings per scheduled invocation, including
listings that have left their feeds. Apply the D1 migrations and deploy the
Worker to start the backfill. To check its progress in D1, run:

```sql
SELECT coalesce(json_extract(doc, '$.analysis.version'), 0) AS version, count(*) AS jobs
FROM jobs
GROUP BY version;
```

When hosting `web/dist`, serve `index.html` for frontend routes and route
`/api/*` to the Go server with the `/api` prefix removed.

Frontend checks:

```bash
make web-lint
make web-typecheck
make web-build
```

See [VPS deployment and D1 migration](deploy/README.md) for the SQLite service and cutover procedure.

### Cloudflare Workers and D1

The Worker serves the React app and handles `/api/jobs/search` and
`/api/jobs/insights` directly against D1. The Cloudflare build uses TypeScript
and needs no Go runtime. The Go service remains available for comparing results.

One Cron Trigger runs every three minutes and rotates through the 20 feeds.
Stripe runs on the hour and Himalayas at minute 15 (UTC). Remotive refreshes
every six hours. A shared trigger alternates between Fungsi.id and Jooble every six minutes, with
an hourly refresh limit. It reads the latest page of open Indonesian jobs via
Fungsi.id’s public MCP, keeps the Fungsi.id posting links, and needs no API key.

To enable **Jooble Indonesia**, set the runtime secret with
`npx wrangler secret put JOOBLE_API_KEY` on the jobs Worker. The Worker checks
each Indonesian feed every 12 minutes. Jooble requests one page for
`software engineer` in Indonesia. D1 reserves the hour before the POST,
limiting this Worker to 24 attempts per day, including failures. Searches,
filters and pagination read D1 without consuming the Jooble quota.

To enable **JSearch Indonesia**, subscribe to JSearch on OpenWeb Ninja and set
the Worker secret with `npx wrangler secret put OPENWEBNINJA_API_KEY` or use
Cloudflare → Workers & Pages → jobs → Settings → Variables and Secrets.
For local Wrangler development use the same name in `.dev.vars`.
Without a key the Worker skips JSearch and hides it in the platform picker.

The trigger at minute 00 checks the D1 lease hourly. At most once every 12 hours,
the Worker requests the first three pages of `lowongan kerja di Indonesia`
(`country=id`) from [search-v2](https://www.openwebninja.com/api/jsearch/docs#GET/search-v2).
This snapshots up to 30 jobs. Each page costs one credit, so scheduled usage is
at most 186 credits per 31 days on the [200/month free plan](https://www.openwebninja.com/api/jsearch).
Browsing and filtering use D1 only. No extra detail or salary requests are made.

Search reads the latest successful snapshot and reports a stale source for up to 24 hours
after a failed refresh. Older observations stay in the daily insights after
their listings leave the feed. Unchanged feed responses skip reprocessing.
Changed feeds update the search index and affected insight dates in one D1
transaction. Measure refresh CPU on your Cloudflare plan before relying on it
for production. The first Stripe import is a full board download and local
tests do not enforce the hosted Workers Free CPU limit.

#### Local Workers development

Install the frontend dependencies and run `make cf-local` to build the UI,
apply the local D1 migrations, and start Wrangler on port 8787. To populate
the local database, invoke the Cron Trigger from Local Explorer. Supply an
epoch timestamp in the feed's UTC slot. The example uses Stripe's slot.

```sh
stripe_slot=$(( $(date +%s) / 3600 * 3600000 ))
curl --fail -X POST 'http://localhost:8787/cdn-cgi/local/explorer/api/local/scheduled?worker=jobs' \
  -H 'Content-Type: application/json' \
  --data "{\"cron\":\"*/3 * * * *\",\"scheduled_time\":$stripe_slot}"
```

Run the parity comparison with both vendor responses saved in a single
directory. The test uses those exact responses in Go and in a local Cloudflare
runtime with an isolated D1 database:

```sh
capture_dir=$(mktemp -d)
curl --fail --location 'https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true' -o "$capture_dir/greenhouse.json"
curl --fail --location 'https://himalayas.app/jobs/api/search' -o "$capture_dir/himalayas.json"
JOBS_PARITY_DIR="$capture_dir" make cf-parity
```

#### Deploy

The Worker serves the app and API at `https://jobs.chan179.com`. The
`chan179.com` zone must be active in the Cloudflare account deploying the
Worker. Cloudflare manages the custom domain's DNS record and TLS certificate.

##### Cloudflare Workers Builds

In [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages), open the existing `jobs` Worker and select **Settings → Builds**.
Connect `Chandra179/jobs` or edit its existing connection. Use the repository root, production branch `main`, build command `make web-install` and deploy command `make cf-deploy`.
GitHub Actions runs checks independently. Workers Builds starts on push without waiting for those checks.

Keep the existing D1 binding. Apply any required schema migrations separately before deploying code that depends on them. Pause automatic deployments during the [SQLite cutover](deploy/README.md).

##### Manual setup for a new environment

Authenticate with Wrangler, create a D1 database named `jobs`, and replace
the placeholder `database_id` in `wrangler.jsonc` with its ID. Apply the D1
migration before deploying. Leave `VITE_API_BASE_URL` unset or set it to
`/api` so the browser calls the Worker on the same origin.

```sh
npx --yes wrangler@4.170.0 login
npx --yes wrangler@4.170.0 d1 create jobs
npx --yes wrangler@4.170.0 d1 migrations apply DB --remote
make cf-deploy
```

The first Cron runs populate the production database. Existing SQLite insights
are separate, so a fresh D1 database starts with the history it collects from
the configured feeds.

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
- `source` selects one enabled provider. Omit it to search them all.
- `role` matches title words and uses the same aliases as `q`, including
  `SWE` for software engineer and `fullstack`, `full-stack`, and `full stack`.
- `company` matches a case-insensitive substring of the company name.
- `posted_from` and `posted_to` are inclusive UTC dates in `YYYY-MM-DD` format.
  Either bound can be omitted. Jobs with unknown publication dates are excluded
  when a date filter is supplied.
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

All 20 sources in the [client catalog](server/client/README.md) are enabled by
default. Employer-specific sources use these public boards:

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

Each feed is refreshed on demand at most hourly, or every six hours for Remotive.
If one feed fails, the endpoint can still return jobs from the other feeds. Its
status is `stale` if it has cached data less than 24 hours old, or `unavailable`
otherwise. If no feed is available, the endpoint returns HTTP 502.

### Daily job insights

```sh
make migrate-up SQLITE_DSN=jobs.db
SQLITE_DSN=jobs.db go run ./server/cmd/job-insights -search-key software-engineer
```

The command collects the configured job feeds, updates SQLite, and prints the
saved rows. Each `job_insights_daily` row has one search key, a UTC posting
date (or `unknown`), and a JSON payload with counts and source excerpts.
Skills and responsibility themes each count at most once per posting ID. The
report covers listings observed in the configured feed batches. Previously
observed listings remain in the report as feeds roll over.

`GET /jobs/insights` reads saved daily summaries from the server's SQLite
database. Use the same `SQLITE_DSN` for the server and the refresh command.

```sh
curl 'http://localhost:8080/jobs/insights?search_key=software-engineer&posted_from=2026-12-08&posted_to=2026-12-09&page=1&page_size=30'
```

- `search_key` is required. The supported key is `software-engineer`.
- `posted_from` and `posted_to` are optional inclusive UTC dates in
  `YYYY-MM-DD` format. The endpoint returns dated rows for trend charts.
- `page` starts at 1. `page_size` defaults to 30 and accepts 1–100.
  Pagination counts saved days within the requested range.
- `days` is ordered newest first. Each row contains `post_date`, the saved
  `payload`, and `updated_at`, the time its summary last changed. A range with
  no saved days returns an empty array.

### Frontend

Install dependencies and start Vite:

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

Frontend checks:

```bash
make web-lint
make web-typecheck
make web-build
```

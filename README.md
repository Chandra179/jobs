## Lux

Lux contains a Go API server and a React frontend.

### Backend

```bash
make run
```

The API listens on `http://localhost:8080`. Health, readiness, and Swagger are
available at `/health`, `/ready`, and `/swagger/index.html`.

### Job search

`GET /jobs/search` returns jobs in a common format, with a `pagination` object
and the status of each source. For example:

```sh
curl 'http://localhost:8080/jobs/search?q=software+engineer&page=1&page_size=20'
curl 'http://localhost:8080/jobs/search?source=himalayas&page=2'
```

- `q` matches words in the title, company, location, description, or other job fields.
- `source` selects one enabled provider. Omit it to search them all.
- `page` starts at 1. `page_size` defaults to 20 and accepts 1–100.
- Pagination applies to the cached vendor batches. It does not represent every
  posting available upstream. Hacker News and SmartRecruiters fetch detail
  for up to 10 postings per refresh.

The default providers are Jobicy, Himalayas, Remotive, Remote OK, We Work
Remotely, and Stripe’s public Greenhouse board (`greenhouse:stripe`).
Override the set with a comma-separated `JOB_SOURCES` value. For
example, `JOB_SOURCES=jobicy,himalayas,greenhouse:your-board` also loads one
Greenhouse employer board. Board-based sources require `source:board`. See the
[client catalog](server/client/README.md) and the
[research on use and attribution](docs/job-platform-research.md) before enabling
other providers or displaying their data. Keep the source and source listing
URL with each result. Use the supplied application link where available.

Each feed is refreshed on demand at most hourly, or every six hours for Remotive.
If one feed fails, the endpoint can still return jobs from the other feeds. Its
status is `stale` if it has cached data less than 24 hours old, or `unavailable`
otherwise. If no feed is available, the endpoint returns HTTP 502.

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

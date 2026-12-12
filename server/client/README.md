# Job source clients

The Go client reads the 20 public sources identified in the [platform research](../../docs/job-platform-research.md) using credential-free GET requests. Jooble Indonesia uses a JSON POST with an API key. The client returns the raw JSON, RSS, or Atom response for one request.

## Try a source

From the repository root, using the Go version required by `go.mod`:

```sh
go run ./server/client/cmd/fetch
go run ./server/client/cmd/fetch -source himalayas -query country=ID
go run ./server/client/cmd/fetch -source tokyodev
go run ./server/client/cmd/fetch -source smartrecruiters -board BoschGroup -query limit=1
```

With `JOOBLE_API_KEY` in your shell environment, run `go run ./server/client/cmd/fetch -source jooble`. The default search is `software engineer` in `Indonesia`. Use `-query 'keywords=developer&location=Jakarta'` to try a different search.

For employer boards, pass the vendor's public employer identifier. These examples are the boards used for the live check.

| Source ID | Example board | Identifier |
|---|---|---|
| `greenhouse` | `stripe` | Public board token |
| `lever` | `leverdemo` | Public site name on the global Lever API |
| `ashby` | `ashby` | Job board name |
| `smartrecruiters` | `BoschGroup` | Company identifier |
| `recruitee` | `bunq` | Recruitee subdomain |
| `workable` | `epignosis` | Workable subdomain |

Hacker News returns job IDs from its list endpoint. Pass an ID in `-job` to fetch the individual item. Greenhouse, Lever, and SmartRecruiters also support `-job` with `-board`. A Hacker News item may only link to the employer's posting.

Callers in Go can use the same client:

```go
var jobs client.Client
body, err := jobs.Fetch(ctx, "himalayas", client.Options{
    Query: url.Values{"country": {"ID"}},
})
```

## Verify the sources

```sh
go test ./server/client/...
go test -tags=live -count=1 -v -run '^TestLiveSources$' ./server/client
```

The live check makes real requests, including extra detail calls for Hacker News and SmartRecruiters. Run it on demand. GitHub documents anonymous reads for its public Issues API. Managed Cloud networking may supply authentication independently of this client.

## Use the data

Check the research for the downstream display terms of each source. For example, Jobicy requires attribution on its public tier, Himalayas requires its Apply link, and Working Nomads' public endpoint does not establish commercial republication rights. Employer boards expose individual employers' data. A job's description, salary, visa support, or country eligibility may be missing or unstructured. For Indonesia, Himalayas supports `country=ID`. Jobicy's Indonesia query can normalize to APAC, so check the eligibility on each job.

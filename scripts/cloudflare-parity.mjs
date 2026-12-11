import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { readFile, readdir, realpath } from "node:fs/promises"
import { createRequire } from "node:module"
import { isDeepStrictEqual } from "node:util"
import { delimiter, join, resolve } from "node:path"

function difference(actual, expected, path = "response") {
  if (isDeepStrictEqual(actual, expected)) return ""
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)])) {
      const child = difference(actual[key], expected[key], path + "." + key)
      if (child) return child
    }
  }
  if (typeof actual === "string" && typeof expected === "string") {
    let index = 0
    while (index < Math.max(actual.length, expected.length) && actual[index] === expected[index]) index++
    const start = Math.max(0, index - 25)
    return path + " at character " + index + ": Worker " + JSON.stringify(actual.slice(start, index + 45))
      + ", Go " + JSON.stringify(expected.slice(start, index + 45))
  }
  return path + ": Worker " + JSON.stringify(actual)?.slice(0, 200) + ", Go " + JSON.stringify(expected)?.slice(0, 200)
}

const fixtures = process.env.JOBS_PARITY_DIR
if (!fixtures) throw new Error("Set JOBS_PARITY_DIR to a folder containing the captured responses.")
const fixture = (name) => readFile(join(fixtures, name), "utf8")
const rawFeeds = {
  "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true": await fixture("greenhouse.json"),
  "https://himalayas.app/jobs/api/search": await fixture("himalayas.json"),
}
const expected = JSON.parse(await fixture("go-results.json"))
const config = JSON.parse(await readFile("wrangler.jsonc", "utf8"))

// Use the exact runtime and bundler pulled in by the pinned Wrangler CLI.
const cli = (process.env.PATH ?? "").split(delimiter).map((dir) => join(dir, "wrangler")).find(existsSync)
if (!cli) throw new Error("Run this test with Wrangler on PATH.")
const fromWrangler = createRequire(await realpath(cli))
const { build } = fromWrangler("esbuild")
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare")
let runtime
try {
  // A test-only RPC export provides deterministic time and allows a failed
  // refresh to be tested without exposing an ingestion route in production.
  const bundle = await build({
    stdin: {
      contents: `
        import app from "./web/worker/index.ts";
        import { refreshFeed } from "./web/worker/refresh.ts";
        import { feeds, scheduledFeed } from "./web/worker/feeds.ts";
        export default {
          ...app,
          async fetch(request, env) {
            const url = new URL(request.url);
            if (url.pathname === "/test/rotation") {
              const cron = url.searchParams.get("cron");
              const hour = Math.floor(Date.now() / 3600000) * 3600000;
              return Response.json({
                configured: feeds.map(feed => feed.source),
                scheduled: Array.from({ length: 20 }, (_, slot) => scheduledFeed(cron, hour + slot * 180000)?.source)
              });
            }
            if (url.pathname === "/test/scheduled") {
              await app.scheduled({ cron: url.searchParams.get("cron"), scheduledTime: Number(url.searchParams.get("time")) }, env);
              return new Response(null, { status: 204 });
            }
            if (url.pathname === "/test/refresh") {
              try {
                await refreshFeed(env.DB, feeds.find(feed => feed.source === url.searchParams.get("source")), fetch, Number(url.searchParams.get("now")));
                return new Response(null, { status: 204 });
              } catch (error) {
                return new Response(String(error), { status: 500 });
              }
            }
            return app.fetch(request, env);
          }
        };
      `,
      resolveDir: resolve("."),
      loader: "ts",
    },
    write: false, bundle: true, format: "esm", platform: "browser",
  })
  const calls = new Map()
  const override = new Map()
  runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, compatibilityDate: config.compatibility_date,
    d1Databases: { DB: "jobs-parity" },
    assets: {
      directory: config.assets.directory,
      binding: config.assets.binding,
      routerConfig: {
        has_user_worker: true,
        static_routing: { user_worker: [...config.assets.run_worker_first, "/test/*"] },
      },
      assetConfig: { not_found_handling: config.assets.not_found_handling },
    },
    outboundService(request) {
      const url = request.url
      if (!(url in rawFeeds)) throw new Error("Unexpected vendor URL: " + url)
      calls.set(url, (calls.get(url) ?? 0) + 1)
      return override.get(url) ?? new Response(rawFeeds[url], { headers: { "Content-Type": "application/json" } })
    },
  }))
  const db = await runtime.getD1Database("DB")
  for (const file of (await readdir("cloudflare/migrations")).filter((name) => name.endsWith(".sql")).sort()) {
    const migration = await readFile(join("cloudflare/migrations", file), "utf8")
    const statements = migration.trim().split(/;\n(?=\n|CREATE|INSERT)/).map((sql) => db.prepare(sql.trim()))
    await db.batch(statements)
  }

  const stripeURL = Object.keys(rawFeeds)[0]
  const invoke = (route) => runtime.dispatchFetch("http://localhost" + route)
  const refresh = (source, time) => invoke("/test/refresh?source=" + source + "&now=" + time)
  assert.equal(config.triggers.crons.length, 1)
  const rotation = await (await invoke("/test/rotation?cron=" + encodeURIComponent(config.triggers.crons[0]))).json()
  assert.equal(rotation.configured.length, 20)
  assert.deepEqual(rotation.scheduled.sort(), rotation.configured.sort())
  const hourStart = Math.floor(Date.now() / 3_600_000) * 3_600_000
  for (const minute of [0, 15]) {
    const response = await invoke("/test/scheduled?cron=" + encodeURIComponent(config.triggers.crons[0]) +
      "&time=" + (hourStart + minute * 60_000))
    assert.equal(response.status, 204, await response.text())
  }
  const now = Date.now()
  for (const route of ["/", "/jobs", "/saved"]) {
    const response = await runtime.dispatchFetch("http://localhost" + route, { headers: { "Sec-Fetch-Mode": "navigate" } })
    assert.equal(response.status, 200)
    assert.match(await response.text(), /<title>Jobs<\/title>/)
  }
  console.log("PASS both scheduled handlers and frontend routes in the Cloudflare runtime")
  let errors = 0
  for (const [query, go] of Object.entries(expected)) {
    const response = await invoke("/api" + query)
    const result = await response.json()
    try {
      assert.equal(response.status, go.status)
      if (response.ok) {
        for (const day of [...(go.body.days ?? []), ...(result.days ?? [])]) {
          delete day.updated_at
          // The Worker classifies sections before matching duties. The Go
          // reference retains its original extractor.
          delete day.payload.responsibilities
          delete day.payload.posts_with_responsibility_candidates
          delete day.payload.posts_matching_tracked_themes
        }
        if (result.sources) {
          const reference = new Set(go.body.sources.map((source) => source.source))
          const extra = result.sources.filter((source) => !reference.has(source.source))
          assert.ok(extra.every((source) => source.status === "unavailable"))
          result.sources = result.sources.filter((source) => reference.has(source.source))
        }
        assert.deepEqual(result, go.body)
      }
      console.log("PASS", query, result.pagination?.total ?? "")
    } catch (error) {
      errors++
      console.error("FAIL", query, response.status, result.pagination ?? result)
      console.error(response.status !== go.status ? error.message : difference(result, go.body))
    }
  }
  assert.equal(errors, 0, errors + " Go parity cases differed")
  assert.equal([...calls.values()].reduce((sum, n) => sum + n, 0), 2, "search and insights must never fetch vendors")

  const original = await (await invoke("/api/jobs/search?source=greenhouse&page_size=1")).json()
  const insightsBefore = await (await invoke("/api/jobs/insights?search_key=software-engineer&page_size=100")).json()
  override.set(stripeURL, new Response("rate limited", { status: 429, headers: { "Retry-After": "7200" } }))
  const hour = 3_600_000
  const limited = await refresh("greenhouse", now + hour)
  assert.equal(limited.status, 500, await limited.text())
  const stale = await (await invoke("/api/jobs/search?source=greenhouse&page_size=1")).json()
  assert.equal(stale.sources[0].status, "stale")
  assert.deepEqual(stale.jobs, original.jobs)
  await refresh("greenhouse", now + 2 * hour)
  assert.equal(calls.get(stripeURL), 2, "refresh must honor Retry-After")

  override.set(stripeURL, Response.json({ jobs: [] }))
  const empty = await refresh("greenhouse", now + 3 * hour)
  assert.equal(empty.status, 204, await empty.text())
  const removed = await (await invoke("/api/jobs/search?source=greenhouse&page_size=1")).json()
  assert.equal(removed.pagination.total, 0)
  assert.deepEqual(await (await invoke("/api/jobs/insights?search_key=software-engineer&page_size=100")).json(), insightsBefore)
  override.delete(stripeURL)
  const restored = await refresh("greenhouse", now + 4 * hour)
  assert.equal(restored.status, 204, await restored.text())
  assert.deepEqual(await (await invoke("/api/jobs/search?source=greenhouse&page_size=1")).json(), original)
  assert.deepEqual(await (await invoke("/api/jobs/insights?search_key=software-engineer&page_size=100")).json(), insightsBefore)
  console.log("PASS last good snapshot, Retry-After, feed rollover, and unchanged insights")

  const correction = JSON.parse(rawFeeds[stripeURL])
  const listing = correction.jobs.find((job) => /\bsoftware engineer\b/i.test(job.title) && job.first_published)
  assert.ok(listing, "the captured Stripe board needs one dated software engineer listing")
  const correctedDay = "2099-01-01"
  listing.first_published = correctedDay + "T00:00:00Z"
  listing.content = "<h2>Responsibilities</h2><p>Build APIs using PostgreSQL and maintain reliable services for paritycorrection.</p>"
  override.set(stripeURL, Response.json(correction))
  const corrected = await refresh("greenhouse", now + 5 * hour)
  assert.equal(corrected.status, 204, await corrected.text())
  const search = await (await invoke("/api/jobs/search?q=paritycorrection")).json()
  assert.equal(search.pagination.total, 1)
  assert.equal(search.jobs[0].source_id, String(listing.id))
  const insights = await (await invoke("/api/jobs/insights?search_key=software-engineer&posted_from=" + correctedDay)).json()
  assert.equal(insights.days[0].payload.total_posts, 1)
  assert.equal(insights.days[0].payload.skill_counts.postgresql, 1)
  assert.equal(insights.days[0].payload.responsibilities["build-and-operate-services"].posts, 1)
  const daysAfter = await (await invoke("/api/jobs/insights?search_key=software-engineer&page_size=100")).json()
  const sum = (result) => result.days.reduce((total, day) => total + day.payload.total_posts, 0)
  assert.equal(sum(daysAfter), sum(insightsBefore), "a corrected date moves the observation without duplicating it")
  console.log("PASS corrected listing date and description update the search index and insights")
} finally {
  await runtime?.dispose()
}

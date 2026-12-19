import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { DatabaseSync } from "node:sqlite"
import { isDeepStrictEqual } from "node:util"
import { join } from "node:path"
import { openStore } from "../deploy/sqlite.mjs"
import app from "../web/worker/index.ts"
import { feeds, refreshCron, scheduledFeed } from "../web/worker/feeds.ts"
import { refreshFeed } from "../web/worker/refresh.ts"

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
    return path + " at character " + index + ": Node " + JSON.stringify(actual.slice(start, index + 45))
      + ", Go " + JSON.stringify(expected.slice(start, index + 45))
  }
  return path + ": Node " + JSON.stringify(actual)?.slice(0, 200) + ", Go " + JSON.stringify(expected)?.slice(0, 200)
}

const fixtures = process.env.JOBS_PARITY_DIR
if (!fixtures) throw new Error("Set JOBS_PARITY_DIR to a folder containing the captured responses.")
const fixture = (name) => readFile(join(fixtures, name), "utf8")
const rawFeeds = {
  "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true": await fixture("greenhouse.json"),
  "https://himalayas.app/jobs/api/search": await fixture("himalayas.json"),
}
const expected = JSON.parse(await fixture("go-results.json"))
const dir = await mkdtemp(join(tmpdir(), "jobs-parity-"))
const path = join(dir, "jobs.db")
let db
try {
  const sqlite = new DatabaseSync(path)
  try {
    for (const file of (await readdir("cloudflare/migrations")).filter(name => name.endsWith(".sql")).sort())
      sqlite.exec(await readFile(join("cloudflare/migrations", file), "utf8"))
  } finally {
    sqlite.close()
  }
  db = openStore(path)
  const calls = new Map()
  const override = new Map()
  const stripeURL = Object.keys(rawFeeds)[0]
  const invoke = route => app.fetch(new Request("http://localhost" + route), { DB: db })
  const vendor = async input => {
    const url = input instanceof Request ? input.url : String(input)
    if (!Object.hasOwn(rawFeeds, url)) throw new Error("Unexpected vendor URL: " + url)
    calls.set(url, (calls.get(url) ?? 0) + 1)
    return override.get(url) ?? new Response(rawFeeds[url], { headers: { "Content-Type": "application/json" } })
  }
  const refresh = async (source, time) => {
    try {
      await refreshFeed(db, feeds.find(feed => feed.source === source), vendor, time)
      return new Response(null, { status: 204 })
    } catch (error) {
      return new Response(String(error), { status: 500 })
    }
  }
  const now = Date.now()
  const hourStart = Math.floor(now / 3_600_000) * 3_600_000
  for (const minute of [0, 15]) {
    const time = hourStart + minute * 60_000
    const response = await refresh(scheduledFeed(refreshCron, time).source, time)
    assert.equal(response.status, 204, await response.text())
  }
  let errors = 0
  for (const [query, go] of Object.entries(expected)) {
    const response = await invoke("/api" + query)
    const result = await response.json()
    try {
      assert.equal(response.status, go.status)
      if (response.ok) {
        for (const day of [...(go.body.days ?? []), ...(result.days ?? [])]) {
          delete day.updated_at
          // The Node classifies sections before matching duties. The Go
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
  db?.close()
  await rm(dir, { recursive: true })
}

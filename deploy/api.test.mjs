import assert from "node:assert/strict"
import { readFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { api, cronFor } from "./api.mjs"
import { openStore } from "./sqlite.mjs"
import edge from "./edge.mjs"
import { refreshCron, indonesiaCron, scheduledFeed } from "../web/worker/feeds.ts"

test("same 720 daily slots, including alternating Indonesian sources", () => {
  const counts = {}
  for (let m = 0; m < 1440; m++) {
    const time = m * 60000
    const cron = cronFor(time, refreshCron, indonesiaCron)
    if (!cron) continue
    const { source } = scheduledFeed(cron, time)
    counts[source] = (counts[source] ?? 0) + 1
  }
  assert.equal(counts.jooble, 120)
  assert.equal(counts["fungsi-id"], 120)
  assert.equal(counts.greenhouse, 24)
  assert.equal(Object.keys(counts).length, 22)
  assert.equal(Object.values(counts).reduce((a, b) => a + b), 720)
})

test("failed lease rolls back posting and FTS changes", async t => {
  const dir = mkdtempSync(tmpdir() + "/jobs-test-")
  t.after(() => rmSync(dir, { recursive: true }))
  const path = dir + "/db"
  const sqlite = new DatabaseSync(path)
  sqlite.exec(readFileSync(new URL("../cloudflare/migrations/0001_jobs.sql", import.meta.url), "utf8"))
  sqlite.close()
  const db = openStore(path)
  const insert = db.prepare("INSERT INTO jobs(id,source,input_hash,doc,title_terms,metadata_terms,description_terms) VALUES (?, 'greenhouse', 'v1', '{}','engineer','','')")
  assert.throws(() => db.batch([insert.bind("a"), db.prepare("UPDATE feed_state SET last_success=NULL")]))
  const count = db.prepare("SELECT count(*) n FROM job_search WHERE job_search MATCH 'engineer'")
  assert.equal((await count.first()).n, 0)
  await db.batch([insert.bind("a")])
  assert.equal((await count.first()).n, 1)
  db.close()
})

test("only authenticated GETs reach the API", async () => {
  const token = "x".repeat(40)
  const handle = api({ fetch: req => Response.json({ url: req.url }) }, {}, token)
  const send = async (url, authorization, method = "GET") => {
    const response = {
      writeHead(code) { this.status = code; return this },
      end(body) { this.body = body },
    }
    await handle({ url, method, headers: { authorization } }, response)
    return response
  }
  const auth = "Bearer " + token
  const path = "/api/jobs/search?q=go"
  assert.equal((await send(path)).status, 403)
  assert.equal((await send(path, "Bearer " + "a".repeat(40))).status, 403)
  assert.equal((await send("/api/other", auth)).status, 404)
  assert.equal((await send(path, auth, "POST")).status, 404)
  assert.deepEqual(JSON.parse((await send(path, auth)).body), { url: "http://localhost" + path })
})

test("Worker keeps static assets local and sends only its own credential", async t => {
  const token = "t".repeat(40)
  const env = { JOBS_ORIGIN_TOKEN: token, ASSETS: { fetch: () => new Response("site") } }
  const host = "https://jobs.chan179.com"
  const call = path => edge.fetch(new Request(host + path, { headers: { Cookie: "private", Authorization: "client" } }), env)
  assert.equal(await (await call("/")).text(), "site")
  assert.equal((await call("/api/other")).status, 404)
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://jobs-api.chan179.com/api/jobs/search?q=go")
    assert.deepEqual(options.headers, { Authorization: "Bearer " + token })
    assert.equal(options.redirect, "error")
    return Response.json({ jobs: [] })
  })
  assert.deepEqual(await (await call("/api/jobs/search?q=go")).json(), { jobs: [] })
})

test("idle market repair scans only hourly even across cold starts", async () => {
  const { scheduledMarketBackfill } = await import("../web/worker/market.ts")
  let scans = 0
  const coldStore = () => ({
    prepare: () => ({
      first: async () => true,
      bind: () => ({ all: async () => { scans++; return { results: [] } } }),
    }),
  })
  for (let minute = 0; minute < 1440; minute++) {
    const time = minute * 60000
    if (cronFor(time, refreshCron, indonesiaCron)) await scheduledMarketBackfill(coldStore(), time)
  }
  assert.equal(scans, 24)
})

test("market repair drains full batches and stops after the last partial batch", async t => {
  const { scheduledMarketBackfill } = await import("../web/worker/market.ts")
  const dir = mkdtempSync(tmpdir() + "/jobs-repair-")
  t.after(() => rmSync(dir, { recursive: true }))
  const path = dir + "/db"
  const sqlite = new DatabaseSync(path)
  for (const migration of ["0001_jobs.sql", "0003_market.sql"])
    sqlite.exec(readFileSync(new URL("../cloudflare/migrations/" + migration, import.meta.url), "utf8"))
  sqlite.exec(`INSERT INTO jobs(id,source,input_hash,doc,title_terms,metadata_terms,description_terms)
    SELECT CAST(key AS TEXT),'greenhouse','hash','{}','','','' FROM json_each('${JSON.stringify(Array(101).fill(1))}')`)
  sqlite.close()
  const db = openStore(path)
  t.after(() => db.close())
  const run = minute => scheduledMarketBackfill(db, minute * 60000)
  assert.equal(await run(6), 100)
  assert.equal(await run(7), 1)
  await db.prepare("DELETE FROM job_classifications WHERE job_id = '1'").run()
  assert.equal(await run(9), 0)
  assert.equal(await run(66), 1)
})

test("fresh startup tries the next public feed and preserves populated stores", async t => {
  const { seedIfEmpty } = await import("./bootstrap.mjs")
  const dir = mkdtempSync(tmpdir() + "/jobs-seed-")
  t.after(() => rmSync(dir, { recursive: true }))
  const path = dir + "/db"
  const sqlite = new DatabaseSync(path)
  sqlite.exec(readFileSync(new URL("../cloudflare/migrations/0001_jobs.sql", import.meta.url), "utf8"))
  sqlite.exec(readFileSync(new URL("../cloudflare/migrations/0002_add_job_sources.sql", import.meta.url), "utf8"))
  sqlite.close()
  const db = openStore(path)
  t.after(() => db.close())
  const calls = []
  const refresh = async (store, feed) => {
    calls.push(feed.source)
    if (feed.source === "arbeitnow") {
      await store.prepare("INSERT INTO jobs(id,source,input_hash,doc,title_terms,metadata_terms,description_terms) VALUES ('a',?,'h','{}','engineer','','')").bind(feed.source).run()
    }
  }
  await seedIfEmpty(db, refresh)
  await seedIfEmpty(db, refresh)
  assert.deepEqual(calls, ["jobicy", "arbeitnow"])
})

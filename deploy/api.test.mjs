import assert from "node:assert/strict"
import { test } from "node:test"
import { api, cronFor } from "./api.mjs"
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

test("readiness responses cannot be cached, even when storage is unavailable", async () => {
  for (const [first, expected] of [
    [async () => ({ id: 1 }), 200],
    [async () => null, 503],
    [async () => { throw new Error("offline") }, 503],
  ]) {
    const DB = { prepare: () => ({ first }) }
    const headers = new Headers()
    const res = {
      setHeader: (name, value) => headers.set(name, value),
      writeHead(code) { this.status = code; return this },
      end() {},
    }
    await api({}, { DB }, "x".repeat(40))({ url: "/ready" }, res)
    assert.equal(res.status, expected)
    assert.equal(headers.get("Cache-Control"), "no-store")
  }
})

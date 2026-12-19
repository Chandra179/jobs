import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import worker from "../web/worker/index.ts"
import { openStore } from "./sqlite.mjs"
import { api } from "./api.mjs"

async function startOrigin(t) {
  const dir = mkdtempSync(tmpdir() + "/jobs-http-")
  t.after(() => rmSync(dir, { recursive: true }))
  const path = dir + "/jobs.db"
  const sqlite = new DatabaseSync(path)
  const migrations = new URL("../cloudflare/migrations/", import.meta.url)
  for (const file of readdirSync(migrations).sort())
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"))
  sqlite.prepare("UPDATE feed_state SET last_success=?").run(Date.now())
  sqlite.exec(`INSERT INTO jobs(id,source,input_hash,doc,title_terms,metadata_terms,description_terms)
    VALUES ('a','greenhouse','v1','{"id":"a","title":"Engineer"}','engineer','','')`)
  sqlite.close()
  const DB = openStore(path)
  const token = "s".repeat(40)
  const server = createServer(api(worker, { DB }, token))
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => { server.close(); DB.close() })
  return { token, local: "http://127.0.0.1:" + server.address().port }
}

test("Jobs API serves SQLite through the loopback listener", async t => {
  const { token, local: origin } = await startOrigin(t)
  assert.equal((await fetch(origin + "/ready")).status, 200)
  const get = path => fetch(origin + "/api/jobs/" + path, { headers: { Authorization: "Bearer " + token } })
  assert.equal((await get("sources")).status, 200)
  assert.equal((await get("insights?search_key=all")).status, 200)
  const { jobs } = await (await get("search?q=engineer")).json()
  assert.equal(jobs[0].id, "a")
})

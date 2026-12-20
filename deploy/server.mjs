import { createServer } from "node:http"
import worker from "../web/worker/index.ts"
import { refreshCron, indonesiaCron } from "../web/worker/feeds.ts"
import { seedIfEmpty } from "./bootstrap.mjs"
import { openStore } from "./sqlite.mjs"
import { api, cronFor } from "./api.mjs"

const DB = openStore("/data/jobs.db")
const { JOOBLE_API_KEY, OPENWEBNINJA_API_KEY, JOBS_ORIGIN_TOKEN } = process.env
const env = { DB, JOOBLE_API_KEY, OPENWEBNINJA_API_KEY }
const server = createServer(api(worker, env, JOBS_ORIGIN_TOKEN))
server.listen(8080)

const minuteMs = 60_000
let timer
let pending = Promise.resolve()
function tick() {
  const now = Date.now()
  const scheduledTime = now - now % minuteMs
  timer = setTimeout(tick, scheduledTime + minuteMs - now)
  const cron = cronFor(scheduledTime, refreshCron, indonesiaCron)
  if (cron) pending = pending.then(() => worker.scheduled({ cron, scheduledTime }, env))
    .catch(error => console.error("Feed refresh failed", scheduledTime, error.name))
}
if (process.env.JOBS_REFRESH === "on") {
  pending = seedIfEmpty(DB).catch(error => console.error("Initial refresh failed", error.name))
  tick()
}

process.on("SIGTERM", async () => {
  clearTimeout(timer)
  server.close()
  await pending
})

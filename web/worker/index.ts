import { backfillMarket } from "./market.ts"
import { backfillJobAnalysis } from "./job-analysis-backfill.ts"
import { refreshFeed } from "./refresh.ts"
import { insights, QueryError, search } from "./routes.ts"
import { jsearch, listPlatforms, refreshCron, scheduledFeed } from "./feeds.ts"
import type { Env } from "./types.ts"

const nextMarketCheck = new WeakMap<Env["DB"], number>()

const api = new Map<string, (db: Env["DB"], params: URLSearchParams) => Response | Promise<Response>>([
  ["/api/jobs/insights", insights], ["/api/jobs/search", search],
])

function reply(error: string, status: number, headers: HeadersInit = {}) {
  return Response.json({ error }, { status, headers })
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url)
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request)
    const endpoint = url.pathname === "/api/jobs/sources"
      ? () => listPlatforms(Boolean(env.OPENWEBNINJA_API_KEY?.trim()), Boolean(env.JOOBLE_API_KEY?.trim()))
      : api.get(url.pathname)
    if (!endpoint) return reply("API route not found.", 404)
    if (request.method !== "GET") return reply("Use GET for this endpoint.", 405, { Allow: "GET" })
    try {
      return await endpoint(env.DB, url.searchParams)
    } catch (error) {
      if (error instanceof QueryError) return reply(error.message, 400)
      console.error("Jobs API request failed", url.pathname, error)
      return reply("Could not load jobs data.", 500)
    }
  },

  async scheduled(controller: { cron: string; scheduledTime: number }, env: Env) {
    try {
      const processed = await backfillJobAnalysis(env.DB, controller.scheduledTime)
      if (processed) console.log("Job analysis backfill batch", processed)
    } catch (error) {
      console.error("Job analysis backfill failed", error)
    }
    // New listings are classified during refresh. Once the historical queue is
    // drained, avoid scanning every posting again on each scheduled invocation.
    if (controller.scheduledTime >= (nextMarketCheck.get(env.DB) ?? 0)) {
      try {
        const processed = await backfillMarket(env.DB)
        if (processed) console.log("Market backfill batch", processed)
        if (!processed) nextMarketCheck.set(env.DB, controller.scheduledTime + 3_600_000)
      } catch (error) {
        console.error("Market backfill failed", error)
      }
    }
    const feed = scheduledFeed(controller.cron, controller.scheduledTime)
    if (feed) await refreshFeed(env.DB, feed, fetch, controller.scheduledTime, env)
    if (controller.cron === refreshCron && new Date(controller.scheduledTime).getUTCMinutes() === 0) {
      await refreshFeed(env.DB, jsearch, fetch, controller.scheduledTime, env)
    }
  },
}

import { refreshFeed } from "./refresh.ts"
import { insights, QueryError, search } from "./routes.ts"
import { listPlatforms, scheduledFeed } from "./feeds.ts"
import type { Env } from "./types.ts"

const api = new Map<string, (db: Env["DB"], params: URLSearchParams) => Response | Promise<Response>>([
  ["/api/jobs/insights", insights], ["/api/jobs/search", search], ["/api/jobs/sources", listPlatforms],
])

function reply(error: string, status: number, headers: HeadersInit = {}) {
  return Response.json({ error }, { status, headers })
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url)
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request)
    const endpoint = api.get(url.pathname)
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
    const feed = scheduledFeed(controller.cron, controller.scheduledTime)
    if (!feed) return
    await refreshFeed(env.DB, feed, fetch, controller.scheduledTime)
  },
}

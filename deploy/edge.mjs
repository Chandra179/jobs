// The public Worker keeps the React assets and sends only the three Jobs API routes to the authenticated VPS origin.
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request)
    if (!/^\/api\/jobs\/(search|insights|sources)$/.test(url.pathname))
      return Response.json({ error: "API route not found." }, { status: 404 })
    if (request.method !== "GET")
      return Response.json({ error: "Use GET for this endpoint." }, { status: 405, headers: { Allow: "GET" } })
    if (env.JOBS_ORIGIN_TOKEN?.length >= 32) {
      try {
        const result = await fetch("https://jobs-api.chan179.com" + url.pathname + url.search, {
          headers: { Authorization: "Bearer " + env.JOBS_ORIGIN_TOKEN },
          redirect: "error", signal: AbortSignal.timeout(25000),
        })
        if (result.headers.get("content-type")?.includes("application/json"))
          return new Response(result.body, { status: result.status, headers: {
            "Content-Type": "application/json", "Cache-Control": "no-store", "X-Jobs-Backend": "vps-sqlite",
          } })
      } catch {
        console.error("Jobs VPS unavailable")
      }
    }
    return Response.json({ error: "Jobs service unavailable." }, { status: 503 })
  },
}

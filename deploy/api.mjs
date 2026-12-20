import { timingSafeEqual } from "node:crypto"

export function api(handler, env, token) {
  if (!token || token.length < 32) throw new Error("Missing or short JOBS_ORIGIN_TOKEN")
  const expected = Buffer.from("Bearer " + token)
  return async (req, res) => {
    if (req.url === "/ready") {
      res.setHeader("Cache-Control", "no-store")
      try {
        const row = await env.DB.prepare("SELECT id FROM jobs WHERE active=1 LIMIT 1").first()
        return res.writeHead(row ? 200 : 503).end()
      } catch {
        return res.writeHead(503).end()
      }
    }
    const auth = Buffer.from(req.headers.authorization ?? "")
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected))
      return res.writeHead(403).end()
    if (req.method !== "GET" || !/^\/api\/jobs\/(search|sources|insights)(\?|$)/.test(req.url))
      return res.writeHead(404).end()
    try {
      const response = await handler.fetch(new Request("http://localhost" + req.url), env)
      const body = await response.arrayBuffer()
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(body))
    } catch {
      res.writeHead(500).end()
    }
  }
}

export function cronFor(time, refreshCron, indonesiaCron) {
  const minute = new Date(time).getUTCMinutes()
  if (minute % 3 === 0) return refreshCron
  if (minute % 6 === 1) return indonesiaCron
}

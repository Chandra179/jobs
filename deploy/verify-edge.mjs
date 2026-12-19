import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { setTimeout as sleep } from "node:timers/promises"

const origin = "https://jobs-api.chan179.com"
const site = "https://jobs.chan179.com"

async function request(host, path) {
  const response = await fetch(host + "/api/jobs/" + path, {
    redirect: "error", signal: AbortSignal.timeout(30000),
  })
  console.log(host, path, response.status, response.headers.get("X-Jobs-Backend") || "")
  return response
}

async function verifyOrigin() {
  const response = await request(origin, "sources")
  assert.equal(response.status, 403, "The tunnel must reach the protected Jobs API")
  assert.equal(await response.text(), "", "Unexpected proxy error page")
}

async function verifyPublic() {
  for (const [path, key] of [["sources", "platforms"], ["search?page_size=1", "jobs"], ["insights?search_key=all&page_size=1", "days"]]) {
    const response = await request(site, path)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("X-Jobs-Backend"), "vps-sqlite", "The Worker is not forwarding to the VPS")
    const rows = (await response.json())[key]
    assert.ok(Array.isArray(rows) && (key === "days" || rows.length > 0), key)
  }
}

switch (process.argv[2]) {
  case "secret": {
    const secrets = JSON.parse(readFileSync(0, "utf8"))
    assert.ok(secrets.some(secret => secret.name === "JOBS_ORIGIN_TOKEN"), "Set JOBS_ORIGIN_TOKEN on the jobs Worker")
    break
  }
  case "origin":
    await verifyOrigin()
    break
  case "public":
    for (let attempt = 1; ; attempt++) {
      try {
        await verifyPublic()
        break
      } catch (error) {
        if (attempt === 6) throw error
        await sleep(5000)
      }
    }
    break
  default:
    throw new Error("Choose secret, origin or public")
}

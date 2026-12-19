import { readFileSync, writeFileSync } from "node:fs"
const path = new URL("../wrangler.jsonc", import.meta.url)
const config = JSON.parse(readFileSync(path, "utf8"))
if (config.name !== "jobs" || config.main !== "web/worker/index.ts")
  throw new Error("Start from the Jobs D1 configuration")
config.triggers = { crons: [] }
if (process.argv[2] === "vps") {
  config.main = "deploy/edge.mjs"
  delete config.d1_databases
} else if (process.argv[2] !== "pause") {
  throw new Error("Choose pause or vps")
}
writeFileSync(new URL("../wrangler.staged.jsonc", import.meta.url), JSON.stringify(config, null, 2) + "\n")

import { analysisVersion } from "../shared/job-analysis-extractor.ts"
import rules from "../../server/internal/processor/market.json" with { type: "json" }
import { roleSignals } from "./roles.ts"
import type { Database, Posting } from "./types.ts"

export const marketVersion = rules.version
const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
const companyKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^pt /, "").replace(/(?: (?:tbk|inc|ltd|llc|corp|corporation|limited))+$/, "")
const aliases = new Map(rules.companies.flatMap(([name, industry, ...others]) =>
  [name, ...others].map(alias => [companyKey(alias), { name, industry }] as const)))
const functions = rules.functions.map(([name, regex]) => ({ name, pattern: new RegExp("\\b(?:" + regex + ")\\b") }))
const industries = rules.industries.map(([name, regex]) => ({
  name, exact: new RegExp("^(?:" + regex + ")$"),
  description: new RegExp("\\b(?:we are|kami adalah|kami merupakan) (?:an? )?(?:leading )?(?:" + regex + ")(?: company| provider| platform| manufacturer| firm| business| group|$)"),
}))

function jobFunction(job: Posting) {
  const title = normalize((job.title ?? "").split(" @ ")[0])
  const match = functions.find(rule => rule.pattern.test(title))
  if (match) return match.name
  if (job.source === "jobicy" || job.source === "himalayas") {
    const matches = new Set(job.tags?.map(tag => functions.find(rule => rule.pattern.test(normalize(tag)))?.name).filter(Boolean))
    if (matches.size === 1) return [...matches][0] ?? "Unknown"
  }
  return "Unknown"
}

function employer(job: Posting) {
  const name = job.company?.trim() || (job.source === "greenhouse" ? job.board : "") || ""
  const key = companyKey(name)
  if (!key || /^(?:unknown|confidential|undisclosed|anonymous|company confidential)$/.test(key)) return
  const alias = aliases.get(key)
  const identity = { company_id: companyKey(alias?.name ?? name), name: alias?.name ?? name }
  const metadata = industries.find(i => i.exact.test(normalize(job.company_industry ?? "")))
  if (metadata) return { ...identity, industry: metadata.name, method: "metadata", priority: 3 }
  if (alias) return { ...identity, industry: alias.industry, method: "alias", priority: 2 }
  const description = normalize(job.company_description ?? "")
  const matches = industries.filter(i => i.description.test(description))
  if (matches.length === 1) return { ...identity, industry: matches[0].name, method: "description", priority: 1 }
  return { ...identity, industry: "Unknown", method: "unknown", priority: 0 }
}

export function classify(job: Posting, hash: string) {
  return { id: job.id, hash, job_function: jobFunction(job), ...employer(job),
    role: roleSignals(job.title ?? "", job.description ?? "", job.analysis, job.description_formatted ?? job.description) }
}

// Compare the input hash inside the write transaction in case a refresh raced the backfill.
const current = `FROM json_each(?) AS batch JOIN jobs j ON j.id = batch.value ->> 'id'
  AND j.input_hash = batch.value ->> 'hash'`

export function marketWrites(db: Database, rows: ReturnType<typeof classify>[]) {
  if (!rows.length) return []
  const data = JSON.stringify(rows)
  return [
    db.prepare(`INSERT INTO company_industries(company_id,name,industry,method,priority,mapping_version)
      SELECT value ->> 'company_id', value ->> 'name', value ->> 'industry', value ->> 'method', value ->> 'priority', ?
      ${current} WHERE value ->> 'company_id' IS NOT NULL
      ON CONFLICT(company_id) DO UPDATE SET name=excluded.name,
        industry=CASE WHEN excluded.mapping_version=mapping_version AND priority=excluded.priority THEN 'Unknown' ELSE excluded.industry END,
        method=CASE WHEN excluded.mapping_version=mapping_version AND priority=excluded.priority THEN 'conflict' ELSE excluded.method END,
        priority=excluded.priority, mapping_version=excluded.mapping_version, updated_at=CURRENT_TIMESTAMP
      WHERE excluded.mapping_version>mapping_version OR (excluded.mapping_version=mapping_version AND
        (excluded.priority>priority OR (excluded.priority=priority AND excluded.industry<>industry AND method<>'conflict')))`)
      .bind(marketVersion, data),
    db.prepare(`INSERT OR REPLACE INTO job_classifications(job_id,input_hash,mapping_version,job_function,company_id,role_signal)
      SELECT j.id, j.input_hash, ?, value ->> 'job_function', value ->> 'company_id', value ->> 'role' ${current}`)
      .bind(marketVersion, data),
  ]
}

// API deployments and SQLite migrations can arrive in either order.
export async function marketReady(db: Database) {
  return Boolean(await db.prepare(`SELECT count(*) FROM sqlite_master WHERE type='table'
    AND name IN ('company_industries','job_classifications') HAVING count(*)=2`).first())
}

export async function backfillMarket(db: Database, limit = 100) {
  if (!await marketReady(db)) return 0
  const { results } = await db.prepare(`SELECT j.id, j.input_hash, j.doc
    FROM jobs j LEFT JOIN job_classifications c ON c.job_id=j.id
    WHERE c.job_id IS NULL OR c.mapping_version < ? OR c.input_hash <> j.input_hash
      OR (c.role_signal IS NOT NULL AND (
        json_extract(c.role_signal, '$.recruitment_checked') IS NOT 1
        OR coalesce(json_extract(c.role_signal, '$.analysis_version'), 0) < ${analysisVersion}))
    ORDER BY j.post_date DESC LIMIT ?`).bind(marketVersion, limit)
    .all<{ id: string; input_hash: string; doc: string }>()
  if (results.length) await db.batch(marketWrites(db, results.map(row =>
    classify({ ...JSON.parse(row.doc), id: row.id }, row.input_hash))))
  return results.length
}

// Refresh already classifies changed postings. Use one UTC slot per hour for
// historical repairs even on cold Workers. Continue full batches on warm
// Workers and the persistent VPS until the backlog is drained.
const pendingMarket = new WeakSet<Database>()
export async function scheduledMarketBackfill(db: Database, scheduledTime: number) {
  if (new Date(scheduledTime).getUTCMinutes() !== 6 && !pendingMarket.has(db)) return 0
  const limit = 100
  const count = await backfillMarket(db, limit)
  if (count === limit) pendingMarket.add(db)
  else pendingMarket.delete(db)
  return count
}

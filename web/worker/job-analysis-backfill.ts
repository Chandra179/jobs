import { extractExperience } from "./experience.ts"
import { extractJobAnalysis, analysisVersion } from "../shared/job-analysis-extractor.ts"
import { observe } from "./signals.ts"
import { deleteEmptyDays, updateDaily } from "./insights.ts"
import type { Database, Posting, Statement } from "./types.ts"

const storedVersion = "coalesce(json_extract(doc, '$.analysis.version'), 0)"
const encode = new TextEncoder()
const maxBatchBytes = 500_000

// Compare the hash and version inside the update so concurrent refreshes win.
const updateAnalysis = `
WITH incoming AS (
  SELECT value ->> 'id' AS id, value ->> 'hash' AS hash,
    value -> 'analysis' AS analysis, value -> 'experience' AS experience,
    json_extract(value, '$.observation') AS observation
  FROM json_each(?)
)
UPDATE jobs SET doc = CASE WHEN incoming.experience IS NULL
    THEN json_set(doc, '$.analysis', json(incoming.analysis))
    ELSE json_set(doc, '$.analysis', json(incoming.analysis), '$.experience', json(incoming.experience)) END,
  minimum_months = CASE WHEN incoming.experience IS NULL THEN jobs.minimum_months
    ELSE json_extract(incoming.experience, '$.minimum_required_months') END,
  insight_date = CASE WHEN incoming.observation IS NULL THEN jobs.insight_date
    ELSE coalesce(post_date, jobs.insight_date, 'unknown') END,
  observation = CASE WHEN jobs.observation IS NULL OR json_extract(incoming.observation, '$.has_description')
    THEN incoming.observation ELSE jobs.observation END
FROM incoming
WHERE jobs.id = incoming.id AND input_hash = incoming.hash AND ${storedVersion} < ?`

// Rebuild from the saved posting, including inactive jobs no longer in a feed.
export async function backfillJobAnalysis(db: Database, now = Date.now(), limit = 100) {
  const { results } = await db.prepare(`SELECT id, input_hash, doc, expires_ms, observation IS NOT NULL AS observed
    FROM jobs WHERE ${storedVersion} < ? ORDER BY ${storedVersion}, id LIMIT ?`)
    .bind(analysisVersion, limit).all<{
      id: string; input_hash: string; doc: string; expires_ms: number | null; observed: number
    }>()
  if (!results.length) return 0

  const updates: Statement[] = []
  let rows: string[] = []
  let bytes = 0
  function flush() {
    if (rows.length) updates.push(db.prepare(updateAnalysis).bind("[" + rows.join(",") + "]", analysisVersion))
    rows = []
    bytes = 0
  }

  for (const row of results) {
    const job: Posting = JSON.parse(row.doc)
    const text = job.description_formatted ?? job.description ?? ""
    const structured = job.experience?.requirements?.find(r => r.source === "structured")?.min_months
    if (text.trim() && (!job.experience || job.experience.requirements?.length)) {
      job.experience = extractExperience(job.title ?? "", text, structured) ?? job.experience
    }
    job.analysis = extractJobAnalysis(text)
    const observation = row.observed || row.expires_ms === null || row.expires_ms > now ? observe(job, text) : null
    const data = JSON.stringify({ id: row.id, hash: row.input_hash, analysis: job.analysis, experience: job.experience, observation })
    const size = encode.encode(data).length + 1
    if (bytes + size > maxBatchBytes) flush()
    rows.push(data)
    bytes += size
  }
  flush()
  await db.batch([...updates, db.prepare(updateDaily), db.prepare(deleteEmptyDays), db.prepare("DELETE FROM dirty_insight_days")])
  return results.length
}

import { deleteEmptyDays, updateDaily } from "./insights.ts"
import { observe } from "./signals.ts"
import { indexTerms } from "./terms.ts"
import type { Database, Feed, Statement } from "./types.ts"
import { normalize, postingIdentity, vendorRows } from "./vendors.ts"

const hour = 60 * 60 * 1000
const maxResponseBytes = 32 * 1024 * 1024
const maxBatchBytes = 500_000
const encode = new TextEncoder()
// Bump when stored normalization or signals need rebuilding from the feed.
const normalizationVersion = "1:"

const upsertJobs = `
INSERT INTO jobs (id, source, input_hash, doc, published_ms, expires_ms, post_date, company, workplace,
  minimum_months, title_terms, metadata_terms, description_terms, insight_date, observation)
SELECT json_extract(value, '$.id'), ?, json_extract(value, '$.hash'), json_extract(value, '$.doc'),
  json_extract(value, '$.published'), json_extract(value, '$.expires'), json_extract(value, '$.post_date'),
  json_extract(value, '$.company'), json_extract(value, '$.workplace'), json_extract(value, '$.minimum'),
  json_extract(value, '$.title'), json_extract(value, '$.metadata'), json_extract(value, '$.description'),
  json_extract(value, '$.insight_date'), json_extract(value, '$.observation')
FROM json_each(?) WHERE true
ON CONFLICT(id) DO UPDATE SET
  input_hash = excluded.input_hash, doc = excluded.doc, published_ms = excluded.published_ms,
  expires_ms = excluded.expires_ms, post_date = excluded.post_date, company = excluded.company,
  workplace = excluded.workplace, minimum_months = excluded.minimum_months, title_terms = excluded.title_terms,
  metadata_terms = excluded.metadata_terms, description_terms = excluded.description_terms,
  insight_date = CASE WHEN excluded.observation IS NULL THEN jobs.insight_date
    ELSE coalesce(nullif(excluded.insight_date, 'unknown'), jobs.insight_date, 'unknown') END,
  observation = CASE WHEN jobs.observation IS NULL OR json_extract(excluded.observation, '$.has_description')
    THEN excluded.observation ELSE jobs.observation END
WHERE jobs.input_hash <> excluded.input_hash`

async function digest(input: Uint8Array<ArrayBuffer>) {
  const buffer = await crypto.subtle.digest("SHA-256", input)
  return normalizationVersion + Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

async function bodyBytes(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Empty vendor response")
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxResponseBytes) throw new Error("Vendor response exceeded 32 MiB")
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  const body = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.length
  }
  return body
}

async function postingStatements(db: Database, feed: Feed, input: unknown, now: number): Promise<Statement[]> {
  const rows = vendorRows(input)
  const unique = new Map<string, {
    row: (typeof rows)[number]
    identity: NonNullable<ReturnType<typeof postingIdentity>>
  }>()
  for (const row of rows) {
    const identity = postingIdentity(feed, row)
    if (identity && !unique.has(identity.id)) unique.set(identity.id, { row, identity })
  }
  // A malformed non-empty response must not replace the last successful snapshot.
  if (!unique.size && rows.length) throw new Error("No valid listings in vendor response")
  const ids = JSON.stringify([...unique.keys()])
  const prior = await db.prepare("SELECT id, input_hash FROM jobs WHERE id IN (SELECT value FROM json_each(?))").bind(ids)
    .all<{ id: string; input_hash: string }>()
  const hashes = new Map(prior.results.map((row) => [row.id, row.input_hash]))
  const statements: Statement[] = []
  let docs: string[] = []
  let bytes = 0

  function flush() {
    if (docs.length) statements.push(db.prepare(upsertJobs).bind(feed.source, "[" + docs.join(",") + "]"))
    docs = []
    bytes = 0
  }

  for (const { row, identity } of unique.values()) {
    const hash = await digest(encode.encode(JSON.stringify(row)))
    if (hashes.get(identity.id) === hash) continue
    const { posting, blocks } = normalize(feed, row, identity)
    const expires = posting.expires_at ? Date.parse(posting.expires_at) : null
    const observation = expires === null || expires > now ? observe(posting, blocks) : null
    const post_date = posting.published_at?.slice(0, 10)
    const doc = JSON.stringify({
      id: posting.id, hash, doc: posting,
      published: posting.published_at ? Date.parse(posting.published_at) : null,
      expires,
      post_date, company: posting.company?.toLowerCase(), workplace: posting.workplace_type,
      minimum: posting.experience?.minimum_required_months,
      title: indexTerms(posting.title),
      metadata: indexTerms([posting.company, posting.location, posting.workplace_type, posting.employment_type, ...(posting.tags ?? [])].join(" ")),
      description: [...new Set(indexTerms(posting.description ?? "").split(" "))].join(" "),
      insight_date: observation ? post_date ?? "unknown" : null, observation,
    })
    const size = encode.encode(doc).length + 1
    if (size >= maxBatchBytes) throw new Error("A vendor listing exceeded the ingestion size limit")
    if (bytes + size >= maxBatchBytes) flush()
    docs.push(doc)
    bytes += size
  }

  flush()
  return statements.concat(
    db.prepare("UPDATE jobs SET active = 0 WHERE source = ? AND active = 1 AND id NOT IN (SELECT value FROM json_each(?))").bind(feed.source, ids),
    db.prepare("UPDATE jobs SET active = 1 WHERE source = ? AND active = 0 AND id IN (SELECT value FROM json_each(?))").bind(feed.source, ids),
    db.prepare(updateDaily),
    db.prepare(deleteEmptyDays),
    db.prepare("DELETE FROM dirty_insight_days"),
  )
}

function retryTime(value: string | null, now: number) {
  if (!value) return now + hour
  const retry = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value)
  return Number.isSafeInteger(retry) ? Math.max(now + hour, retry) : now + hour
}

export async function refreshFeed(db: Database, feed: Feed, fetchVendor = fetch, now = Date.now()) {
  const token = crypto.randomUUID()
  const lease = await db.prepare(`
    UPDATE feed_state SET lease_until = ?, lock_token = ?
    WHERE source = ? AND next_attempt <= ? AND lease_until <= ? RETURNING feed_hash
  `).bind(now + 20 * 60_000, token, feed.source, now, now).first<{ feed_hash: string | null }>()
  if (!lease) return
  let next = now + hour
  try {
    const response = await fetchVendor(feed.url, {
      headers: { Accept: "application/json", "User-Agent": "Jobs-Job-Client/1.0" },
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) {
      next = retryTime(response.headers.get("Retry-After"), now)
      await response.body?.cancel()
      throw new Error("Vendor returned HTTP " + response.status)
    }
    const body = await bodyBytes(response)
    const feedHash = await digest(body)
    const writes = feedHash === lease.feed_hash ? [] : await postingStatements(db, feed, JSON.parse(new TextDecoder().decode(body)), now)
    // A superseded lease violates the NOT NULL constraint and rolls back this
    // entire batch, including the search index and daily insight updates.
    writes.push(db.prepare(`
      UPDATE feed_state SET last_success = CASE WHEN lock_token = ? THEN ? ELSE NULL END,
        next_attempt = ?, failed = 0, lease_until = 0, lock_token = '', feed_hash = ? WHERE source = ?
    `).bind(token, now, next, feedHash, feed.source))
    await db.batch(writes)
  } catch (error) {
    await db.prepare(`
      UPDATE feed_state SET failed = 1, next_attempt = ?, lease_until = 0, lock_token = ''
      WHERE source = ? AND lock_token = ?
    `).bind(next, feed.source, token).run()
    throw error
  }
}

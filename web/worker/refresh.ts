import { classify, marketReady, marketWrites } from "./market.ts"
import { deleteEmptyDays, updateDaily } from "./insights.ts"
import type { Feed } from "./feeds.ts"
import { observe } from "./signals.ts"
import { extractJobAnalysis } from "../shared/job-analysis-extractor.ts"
import { indexTerms } from "./terms.ts"
import type { Database, Env, Statement } from "./types.ts"
import { eligibleRow, jsonRows, normalize, postingIdentity, record, text, xmlRows, type VendorRecord } from "./vendors.ts"

const hour = 60 * 60 * 1000
const maxResponseBytes = 32 * 1024 * 1024
// D1 allows up to 2 MB for a bound string. A larger chunk also accommodates
// provider listings with unusually long descriptions without truncation.
const maxBatchBytes = 1_000_000
const encode = new TextEncoder()
// Bump when stored normalization or signals need rebuilding from the feed.
const normalizationVersion = "10:"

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

async function postingStatements(db: Database, feed: Feed, rows: VendorRecord[], defaults: VendorRecord, now: number): Promise<Statement[]> {
  const unique = new Map<string, {
    row: (typeof rows)[number]
    identity: NonNullable<ReturnType<typeof postingIdentity>>
  }>()
  for (const row of rows) {
    if (!eligibleRow(feed, row)) continue
    const identity = postingIdentity(feed, row)
    if (identity && !unique.has(identity.id)) unique.set(identity.id, { row, identity })
  }
  // A malformed non-empty response must not replace the last successful snapshot.
  if (!unique.size && rows.some((row) => eligibleRow(feed, row))) throw new Error("No valid listings in vendor response")
  const ids = JSON.stringify([...unique.keys()])
  const prior = await db.prepare("SELECT id, input_hash FROM jobs WHERE id IN (SELECT value FROM json_each(?))").bind(ids)
    .all<{ id: string; input_hash: string }>()
  const hashes = new Map(prior.results.map((row) => [row.id, row.input_hash]))
  const statements: Statement[] = []
  const ready = await marketReady(db)
  const classifications: ReturnType<typeof classify>[] = []
  let docs: string[] = []
  let bytes = 0

  function flush() {
    if (docs.length) statements.push(db.prepare(upsertJobs).bind(feed.source, "[" + docs.join(",") + "]"))
    docs = []
    bytes = 0
  }

  for (const { row, identity } of unique.values()) {
    const hash = await digest(encode.encode(JSON.stringify(feed.source === "workable" ? [row, defaults.name] : row)))
    if (hashes.get(identity.id) === hash) continue
    const { posting, blocks } = normalize(feed, row, identity, defaults)
    posting.analysis = extractJobAnalysis(blocks)
    const expires = posting.expires_at ? Date.parse(posting.expires_at) : null
    const observation = expires === null || expires > now ? observe(posting, blocks) : null
    const post_date = posting.published_at?.slice(0, 10)
    const classification = classify(posting, hash)
    if (ready) classifications.push(classification)
    const doc = JSON.stringify({
      id: posting.id, hash, doc: ready ? posting : { ...posting, roleSignals: classification.role },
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
  for (let i = 0; i < classifications.length; i += 250) {
    statements.push(...marketWrites(db, classifications.slice(i, i + 250)))
  }
  return statements.concat(
    db.prepare("UPDATE jobs SET active = 0 WHERE source = ? AND active = 1 AND id NOT IN (SELECT value FROM json_each(?))").bind(feed.source, ids),
    db.prepare("UPDATE jobs SET active = 1 WHERE source = ? AND active = 0 AND id IN (SELECT value FROM json_each(?))").bind(feed.source, ids),
    db.prepare(updateDaily),
    db.prepare(deleteEmptyDays),
    db.prepare("DELETE FROM dirty_insight_days"),
  )
}

function retryTime(value: string | null, now: number, normal: number) {
  if (!value) return normal
  const retry = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value)
  return Number.isSafeInteger(retry) ? Math.max(normal, retry) : normal
}

class VendorResponseError extends Error {
  readonly retryAfter: string | null

  constructor(retryAfter: string | null, status: number) {
    super("Vendor returned HTTP " + status)
    this.retryAfter = retryAfter
  }
}

async function fetchVendorBody(response: Response) {
  if (!response.ok) {
    await response.body?.cancel()
    throw new VendorResponseError(response.headers.get("Retry-After"), response.status)
  }
  return bodyBytes(response)
}

type VendorRequest = (url: string, init?: RequestInit) => Promise<Response>

async function fetchFeedBody(feed: Feed, request: VendorRequest, key?: string) {
  if (feed.source === "fungsi-id") return fetchFungsiBody(feed.url, request)
  if (feed.source === "jooble" && key) {
    // The API key is part of the path. Never follow redirects or log the request URL.
    const response = await request(feed.url + encodeURIComponent(key), {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keywords: "software engineer", location: "Indonesia" }),
    }).catch(() => { throw new Error("Jooble request failed") })
    return fetchVendorBody(response)
  }
  return fetchVendorBody(await request(feed.url, key
    ? { headers: { "X-API-Key": key }, redirect: "error" }
    : undefined))
}

async function fetchFungsiBody(url: string, request: VendorRequest) {
  const headers = new Headers({ Accept: "application/json, text/event-stream", "Content-Type": "application/json" })
  function post(message: VendorRecord) {
    return request(url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...message }) })
  }
  async function result(response: Response, id: number) {
    const body = new TextDecoder().decode(await fetchVendorBody(response))
    const messages = response.headers.get("Content-Type")?.includes("text/event-stream")
      ? body.split(/\r?\n\r?\n/).map((event) => event.split(/\r?\n/)
        .filter((line) => line.startsWith("data:")).map((line) => line.slice(5)).join("\n")).filter(Boolean)
      : [body]
    for (const message of messages) {
      const reply = record(JSON.parse(message))
      if (reply.id !== id) continue
      const value = record(reply.result)
      if (reply.error || !reply.result || value.isError) break
      return value
    }
    throw new Error("Fungsi.id MCP returned an unsuccessful response")
  }
  const hello = await post({ id: 1, method: "initialize", params: {
    protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Jobs", version: "1.0" },
  } })
  const version = text((await result(hello, 1)).protocolVersion)
  if (!version) throw new Error("Fungsi.id MCP did not negotiate a protocol version")
  headers.set("MCP-Protocol-Version", version)
  const session = hello.headers.get("MCP-Session-Id")
  if (session) headers.set("MCP-Session-Id", session)

  const initialized = await post({ method: "notifications/initialized" })
  if (!initialized.ok) await fetchVendorBody(initialized)
  else await initialized.body?.cancel()

  const listings = await result(await post({
    id: 2, method: "tools/call", params: { name: "search_jobs", arguments: { page: 1 } },
  }), 2)
  const content = Array.isArray(listings.content) ? listings.content.map(record) : []
  const data = listings.structuredContent ?? JSON.parse(text(content.find((part) => part.type === "text")?.text))
  const jobs = record(data).jobs
  if (!Array.isArray(jobs)) throw new Error("Fungsi.id MCP response did not contain a jobs array")
  return encode.encode(JSON.stringify({ jobs }))
}

async function fetchDetails(feed: Feed, raw: unknown, request: (url: string) => Promise<Response>) {
  const candidates = jsonRows(feed, raw).slice(0, 10)
  const details: VendorRecord[] = []
  for (let start = 0; start < candidates.length; start += 4) {
    const batch = await Promise.all(candidates.slice(start, start + 4).map(async (row) => {
      const id = text(feed.details === "hacker-news" ? row : record(row).id)
      if (!/^[A-Za-z0-9_-]+$/.test(id)) return null
      const url = feed.details === "hacker-news"
        ? "https://hacker-news.firebaseio.com/v0/item/" + id + ".json"
        : "https://api.smartrecruiters.com/v1/companies/" + feed.board + "/postings/" + id
      const result = await request(url)
      if ([404, 410].includes(result.status)) {
        await result.body?.cancel()
        return null
      }
      const detail = JSON.parse(new TextDecoder().decode(await fetchVendorBody(result)))
      return detail === null ? null : record(detail)
    }))
    details.push(...batch.filter((row): row is VendorRecord => row !== null))
  }
  return details
}

export async function refreshFeed(db: Database, feed: Feed, fetchVendor = fetch, now = Date.now(), keys: Pick<Env, "JOOBLE_API_KEY" | "OPENWEBNINJA_API_KEY"> = {}) {
  const requiresKey = feed.source === "jsearch" || feed.source === "jooble"
  const key = feed.source === "jooble" ? keys.JOOBLE_API_KEY?.trim()
    : feed.source === "jsearch" ? keys.OPENWEBNINJA_API_KEY?.trim() : undefined
  if (requiresKey && !key) return
  const next = now + (feed.intervalHours ?? 1) * hour
  const token = crypto.randomUUID()
  const lease = await db.prepare(`
    INSERT INTO feed_state (source, lease_until, lock_token) VALUES (?, ?, ?)
    ON CONFLICT(source) DO UPDATE SET lease_until = excluded.lease_until, lock_token = excluded.lock_token
    WHERE next_attempt <= ? AND lease_until <= ? RETURNING feed_hash
  `).bind(feed.source, requiresKey ? next : now + 20 * 60_000, token, now, now).first<{ feed_hash: string | null }>()
  if (!lease) return
  try {
    const signal = AbortSignal.timeout(feed.source === "jsearch" ? 60_000 : 30_000)
    const request: VendorRequest = (url, init) => {
      const headers = new Headers({
        Accept: feed.format ? "application/rss+xml, application/atom+xml, application/xml, text/xml" : "application/json",
        "User-Agent": "Jobs-Job-Client/1.0",
      })
      new Headers(init?.headers).forEach((value, name) => headers.set(name, value))
      return fetchVendor(url, { ...init, headers, signal })
    }
    const body = await fetchFeedBody(feed, request, key)
    const decode = () => new TextDecoder().decode(body)
    const detail = feed.details ? await fetchDetails(feed, JSON.parse(decode()), request) : null
    const feedHash = await digest(detail ? encode.encode(JSON.stringify(detail)) : body)
    let writes: Statement[] = []
    if (feedHash !== lease.feed_hash) {
      const raw = feed.format || detail ? null : JSON.parse(decode())
      const rows = detail ?? (feed.format ? xmlRows(feed, decode()) : jsonRows(feed, raw).map(record))
      writes = await postingStatements(db, feed, rows, record(raw), now)
    }
    // A superseded lease violates the NOT NULL constraint and rolls back this
    // entire batch, including the search index and daily insight updates.
    writes.push(db.prepare(`
      UPDATE feed_state SET last_success = CASE WHEN lock_token = ? THEN ? ELSE NULL END,
        next_attempt = ?, failed = 0, lease_until = 0, lock_token = '', feed_hash = ? WHERE source = ?
    `).bind(token, now, next, feedHash, feed.source))
    await db.batch(writes)
  } catch (error) {
    const retry = error instanceof VendorResponseError ? retryTime(error.retryAfter, now, next) : next
    await db.prepare(`
      UPDATE feed_state SET failed = 1, next_attempt = ?, lease_until = 0, lock_token = ''
      WHERE source = ? AND lock_token = ?
    `).bind(retry, feed.source, token).run()
    throw error
  }
}

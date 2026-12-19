import { intelligence } from "./intelligence.ts"
import roles from "../../server/internal/processor/roles.json" with { type: "json" }
import { marketReady } from "./market.ts"
import { indexToken, searchTokens } from "./terms.ts"
import { feeds } from "./feeds.ts"
import { allJobsDaily, searchDaily } from "./insights.ts"
import { jobRecencyOptions, recencyStart } from "../shared/job-recency.ts"
import type { Database, SQLValue } from "./types.ts"
import locations from "../../server/internal/jobs/locations.json" with { type: "json" }

const jobExperienceMinimums = { "over-2": 25, "over-4": 49, "over-6": 73 } as const
const internshipTerms = ["intern", "interns", "internship", "internships"]
const locationSeparators = ",.;/-()[]|–—\t\n\r"

function locationWords(sql: string) {
  const separated = Array.from(locationSeparators).reduce(
    (value, separator) => "replace(" + value + ", char(" + separator.codePointAt(0) + "), ' ')", sql,
  )
  return "' ' || trim(replace(replace(replace(lower(" + separated + "), '  ', ' '), '  ', ' '), '  ', ' ')) || ' '"
}

const staleAge = 24 * 60 * 60 * 1000
const updatedMs = "round(unixepoch(json_extract(j.doc, '$.updated_at'), 'subsec') * 1000)"
const activityMs = `coalesce(max(j.published_ms, ${updatedMs}), j.published_ms, ${updatedMs})`
const experienceQuery = /(?:^|[\s,])(?:(with|requiring|requires|having)\s+)?(?:(at\s+least|minimum(?:\s+of)?)\s+)?([0-9]+(?:\.[0-9]{1,2})?)\s*(\+)?\s*(years?|yrs?|y|months?|mos?|exp(?:erience)?)\.?(?:\s*(\+))?(?:\s+(?:of\s+)?(?:(?:work|professional)\s+)?experience)?\s*$/i

export class QueryError extends Error {}

function text(params: URLSearchParams, key: string, limit: number) {
  const value = params.get(key) ?? ""
  if (Array.from(value).length > limit) throw new QueryError(key + " exceeds " + limit + " characters")
  return value
}

function integer(params: URLSearchParams, key: string, min: number, max: number) {
  const value = params.get(key)
  if (value === null || value === "") return undefined
  const number = Number(value)
  if (!/^[-+]?\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new QueryError(key + " must be an integer from " + min + " to " + max)
  }
  return number
}

function dateBounds(params: URLSearchParams) {
  function day(key: string) {
    const value = params.get(key) ?? ""
    if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) {
      throw new QueryError("Use YYYY-MM-DD for dates")
    }
    return value
  }
  const from = day("posted_from")
  const to = day("posted_to")
  if (to && from > to) throw new QueryError("posted_from must be on or before posted_to")
  return { from, to }
}

function pageBounds(params: URLSearchParams, defaultSize: number) {
  const pageSize = integer(params, "page_size", 1, 100) ?? defaultSize
  const page = integer(params, "page", 1, Number.MAX_SAFE_INTEGER) ?? 1
  const offset = Math.min(Number.MAX_SAFE_INTEGER, (page - 1) * pageSize)
  return { page, pageSize, offset }
}

function pagination(page: number, pageSize: number, total: number) {
  const total_pages = Math.ceil(total / pageSize)
  return { page, page_size: pageSize, total, total_pages, has_next: page < total_pages }
}

function experienceFilters(params: URLSearchParams) {
  let query = text(params, "q", 200)
  let candidate = integer(params, "candidate_experience_months", 0, 1200)
  let required = integer(params, "min_required_experience_months", 0, 1200)
  const match = experienceQuery.exec(query)
  if (match) {
    const [, verb, minimum, number, leading, unit, trailing] = match
    const months = Number(number) * (unit.toLowerCase().startsWith("m") ? 1 : 12)
    if (months > 1200) throw new QueryError("search experience must be between 0 and 1200 months")
    if (minimum || leading || trailing || /^(?:requiring|requires)$/i.test(verb ?? "")) required ??= Math.ceil(months)
    else candidate ??= Math.floor(months)
    query = query.slice(0, match.index).trim()
  }
  if (required !== undefined && candidate !== undefined && required > candidate) {
    throw new QueryError("min_required_experience_months must be at most candidate_experience_months when both are supplied")
  }
  return { query, candidate, required }
}

function matchSearch(params: URLSearchParams, now: number, activityDays = false) {
  const { from, to } = dateBounds(params)
  const period = params.get("recency") ?? ""
  const recency = jobRecencyOptions.find(([id]) => id === period)?.[0]
  if (period && !recency) throw new QueryError("recency must be 24h, week, or month")
  const day = activityDays && recency ? `date(${activityMs} / 1000.0, 'unixepoch')` : "j.post_date"
  const { query, candidate, required } = experienceFilters(params)
  const company = text(params, "company", 100).trim().toLowerCase()
  const title = searchTokens(text(params, "role", 100)).map(indexToken)
  const sourceParams = params.getAll("source")
  if (sourceParams.length > 50 || sourceParams.some((value) => value.length > 50)) throw new QueryError("invalid source")
  const sources = [...new Set(sourceParams.map((value) => value.trim()).filter(Boolean))]
  function selections(key: string, allowed: string[]) {
    const ids = [...new Set(params.getAll(key).filter(Boolean))]
    if (ids.some(id => !allowed.includes(id))) throw new QueryError("invalid " + key)
    return ids
  }
  const workplaces = selections("workplace_type", ["remote", "hybrid", "onsite"])
  const locationKeys = selections("location", Object.keys(locations))
  const experiences = selections("job_experience", ["internship", "none", ...Object.keys(jobExperienceMinimums)])
  const sort = params.get("sort") ?? ""
  if (sources.some((source) => !feeds.some((feed) => feed.source === source))) {
    throw new QueryError("job source is not enabled")
  }
  if (sort && sort !== "relevance" && sort !== "newest") throw new QueryError("invalid sort")

  const terms = searchTokens(query).map(indexToken)
  const fullText = [...new Set(terms)].concat([...new Set(title)].map((term) => "title_terms : " + term)).join(" AND ")
  const useRank = terms.length > 0 && sort !== "newest"
  const values: SQLValue[] = [now - staleAge, now]
  const conditions = ["j.active = 1", "f.last_success > 0 AND (f.failed = 0 OR f.last_success > ?)",
    "(j.expires_ms IS NULL OR j.expires_ms > ?)"]
  function where(sql: string, value: SQLValue) {
    conditions.push(sql)
    values.push(value)
  }
  if (sources.length) where("j.source IN (SELECT value FROM json_each(?))", JSON.stringify(sources))
  if (workplaces.length) where("j.workplace IN (SELECT value FROM json_each(?))", JSON.stringify(workplaces))
  const locationConditions = locationKeys.map(key => {
    const location = locations[key as keyof typeof locations]
    const jobLocation = "coalesce(json_extract(j.doc, '$.location'), '')"
    const words = locationWords(jobLocation)
    const termWords = "json_extract(term.value, '$[1]')"
    const locationMatch = "exact" in location && location.exact
      ? words + " = " + termWords : "instr(" + words + ", " + termWords + ") > 0"
    const terms = location.terms.map((term) => [term, " " + Array.from(term, (letter) =>
      locationSeparators.includes(letter) ? " " : letter).join("").trim().replace(/\s+/gu, " ") + " "])
    values.push(JSON.stringify(location.codes), JSON.stringify(terms))
    return `(
      EXISTS (SELECT 1 FROM json_each(?) code WHERE upper(trim(${jobLocation})) = code.value
        OR EXISTS (SELECT 1 FROM json_each(j.doc, '$.eligible_countries') c WHERE upper(trim(c.value)) = code.value))
      OR EXISTS (SELECT 1 FROM json_each(?) term WHERE ${locationMatch}
        OR EXISTS (SELECT 1 FROM json_each(j.doc, '$.eligible_countries') c WHERE lower(trim(c.value)) = json_extract(term.value, '$[0]')))
    )`
  })
  if (locationConditions.length) conditions.push("(" + locationConditions.join(" OR ") + ")")
  if (company) where("instr(j.company, ?) > 0", company)
  if (from) where(day + " >= ?", from)
  if (to) where(day + " <= ?", to)
  if (recency) {
    where(activityMs + " >= ?", recencyStart(recency, now))
    where(activityMs + " <= ?", now)
  }
  if (candidate !== undefined) where("j.minimum_months <= ?", candidate)
  if (required !== undefined) where("j.minimum_months >= ?", required)
  const experienceConditions = experiences.map(id => {
    if (id === "none") return "j.minimum_months = 0"
    if (id !== "internship") {
      values.push(jobExperienceMinimums[id as keyof typeof jobExperienceMinimums])
      return "j.minimum_months >= ?"
    }
    values.push(JSON.stringify(internshipTerms))
    return `EXISTS (SELECT 1 FROM json_each(?) term WHERE instr(' ' || j.title_terms || ' ', ' ' || term.value || ' ') > 0
      OR instr(${locationWords("coalesce(json_extract(j.doc, '$.employment_type'), '')")}, ' ' || term.value || ' ') > 0)`
  })
  if (experienceConditions.length) conditions.push("(" + experienceConditions.join(" OR ") + ")")
  if (fullText) where("job_search MATCH ?", fullText)
  const matched = `
    FROM jobs j JOIN feed_state f ON f.source = j.source
    ${fullText ? "JOIN job_search ON job_search.rowid = j.rowid" : ""}
    WHERE ${conditions.join(" AND ")}`
  return { matched, values, terms, useRank, sources, candidate, required, day, sortDate: recency ? activityMs : "j.published_ms" }
}

type FeedState = { source: string; last_success: number; failed: number }

function sourceStatuses(states: FeedState[], selected: string[], now: number) {
  return feeds.filter((feed) => selected.length ? selected.includes(feed.source)
    : (feed.source !== "jsearch" && feed.source !== "jooble") || states.some((state) => state.source === feed.source)).map((feed) => {
    const state = states.find((state) => state.source === feed.source)
    const status = !state?.last_success ? "unavailable" : !state.failed ? "ready"
      : state.last_success > now - staleAge ? "stale" : "unavailable"
    return { source: feed.source, board: feed.board, status }
  })
}

export async function search(db: Database, params: URLSearchParams, now = Date.now()) {
  const { page, pageSize, offset } = pageBounds(params, 20)
  const { matched, values, terms, useRank, sources: selected, candidate, required, sortDate } = matchSearch(params, now)
  // Title phrase, title terms (including repeats), then distinct metadata
  // terms. Both sort modes break ties by the applicable date and posting ID.
  const rank = useRank ? `
    instr(' ' || j.title_terms || ' ', ?) > 0 DESC,
    (SELECT count(*) FROM json_each(?) term
      WHERE instr(' ' || j.title_terms || ' ', ' ' || term.value || ' ') > 0) DESC,
    (SELECT count(DISTINCT term.value) FROM json_each(?) term
      WHERE instr(' ' || j.title_terms || ' ', ' ' || term.value || ' ') = 0
        AND instr(' ' || j.metadata_terms || ' ', ' ' || term.value || ' ') > 0) DESC,` : ""
  const rankValues = useRank ? [" " + terms.join(" ") + " ", JSON.stringify(terms), JSON.stringify(terms)] : []
  const [states, count, items] = await db.batch<{
    total: number; doc: string
  } & FeedState>([
    db.prepare("SELECT source, last_success, failed FROM feed_state"),
    db.prepare("SELECT count(*) AS total " + matched).bind(...values),
    db.prepare("SELECT json_remove(j.doc, '$.roleSignals', '$.company_description', '$.company_industry') AS doc " + matched + " ORDER BY " + rank + sortDate + " DESC, j.id LIMIT ? OFFSET ?")
      .bind(...values, ...rankValues, pageSize, offset),
  ])
  const sources = sourceStatuses(states.results, selected, now)
  if (sources.every((item) => item.status === "unavailable")) {
    return Response.json({ error: "job feeds unavailable", sources }, { status: 502 })
  }
  const experience_filter = candidate !== undefined || required !== undefined ? {
    candidate_experience_months: candidate, min_required_experience_months: required,
  } : undefined
  return Response.json({
    jobs: items.results.map((item) => JSON.parse(item.doc)),
    sources, pagination: pagination(page, pageSize, count.results[0].total), experience_filter,
  })
}

async function recentSearchInsights(db: Database, params: URLSearchParams, now: number) {
  const { page, pageSize, offset } = pageBounds(params, 30)
  const { from, to } = dateBounds(params)
  const end = to || new Date(now).toISOString().slice(0, 10)
  const earliest = new Date(Math.max(Date.parse("0000-01-01"), Date.parse(end) - 29 * 86400000)).toISOString().slice(0, 10)
  if (from > end) throw new QueryError("posted_from must be on or before posted_to")
  const searchParams = new URLSearchParams(params)
  searchParams.set("posted_from", from > earliest ? from : earliest)
  searchParams.set("posted_to", end)
  const { matched, values, sources: selected, day } = matchSearch(searchParams, now, true)
  const [states, days] = await db.batch<FeedState & { post_date: string; payload: string }>([
    db.prepare("SELECT source, last_success, failed FROM feed_state"),
    db.prepare(searchDaily(matched, await marketReady(db), day)).bind(...values),
  ])
  const sources = sourceStatuses(states.results, selected, now)
  if (sources.every((item) => item.status === "unavailable")) {
    return Response.json({ error: "job feeds unavailable", sources }, { status: 502 })
  }
  return Response.json({
    search_key: "search",
    days: days.results.slice(offset, offset + pageSize).map(({ post_date, payload }) => ({ post_date, payload: JSON.parse(payload) })),
    sources,
    pagination: pagination(page, pageSize, days.results.length),
  })
}

export async function insights(db: Database, params: URLSearchParams, now = Date.now()) {
  const search_key = text(params, "search_key", 64)
  if (!search_key) throw new QueryError("search_key is required")
  if (search_key === "intelligence") {
    const role = text(params, "role", 64)
    const weeks = Number(params.get("weeks"))
    if (!role || !roles.some(([name]) => name === role) || ![4, 8, 12].includes(weeks)) {
      throw new QueryError("Select a tracked role and a 4, 8 or 12 week period.")
    }
    return Response.json(await intelligence(db, role, weeks, now))
  }
  if (search_key === "search") return recentSearchInsights(db, params, now)
  if (search_key !== "software-engineer" && search_key !== "all") throw new QueryError("unknown job insights search key")
  const { from, to } = dateBounds(params)
  const { page, pageSize, offset } = pageBounds(params, 30)
  const allJobs = search_key === "all"
  const values: string[] = allJobs ? [] : [search_key]
  // Count stored listings by publication date, including listings that have left the active feed.
  let filters = allJobs ? " FROM jobs JOIN feed_state USING (source) WHERE post_date IS NOT NULL"
    : " FROM job_insights_daily WHERE search_key = ? AND post_date <> 'unknown'"
  if (from) {
    filters += " AND post_date >= ?"
    values.push(from)
  }
  if (to) {
    filters += " AND post_date <= ?"
    values.push(to)
  }
  const countSql = allJobs ? "SELECT count(DISTINCT post_date) AS total" : "SELECT count(*) AS total"
  const rowsSql = allJobs ? allJobsDaily(filters, await marketReady(db))
    : "SELECT post_date, updated_at, payload" + filters + " ORDER BY post_date DESC LIMIT ? OFFSET ?"
  const [count, items] = await db.batch<{ total: number; post_date: string; updated_at: string; payload: string }>([
    db.prepare(countSql + filters).bind(...values),
    db.prepare(rowsSql)
      .bind(...values, pageSize, offset),
  ])
  return Response.json({
    search_key,
    days: items.results.map((day) => ({ ...day, payload: JSON.parse(day.payload) })),
    pagination: pagination(page, pageSize, count.results[0].total),
  })
}

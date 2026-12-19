import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"

import { backfillMarket, classify, marketVersion } from "./market.ts"
import { backfillJobAnalysis } from "./job-analysis-backfill.ts"
import { indonesiaCron, jsearch, listPlatforms, refreshCron, scheduledFeed } from "./feeds.ts"
import { refreshFeed } from "./refresh.ts"
import { insights, QueryError, search } from "./routes.ts"
import { indexTerms } from "./terms.ts"
import type { Database, SQLValue, Statement } from "./types.ts"

function migrate(sqlite: DatabaseSync) {
  for (const migration of ["0001_jobs.sql", "0003_market.sql", "0004_job_analysis.sql"]) {
    sqlite.exec(readFileSync(new URL("../../cloudflare/migrations/" + migration, import.meta.url), "utf8"))
  }
}

test("reprocesses saved and inactive postings and includes every title in search insights", async () => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const now = Date.parse("2026-12-12T01:00:00Z")
  sqlite.prepare("UPDATE feed_state SET last_success = ?").run(now)
  const insert = sqlite.prepare(
    "INSERT INTO jobs (id, source, active, input_hash, doc, post_date, title_terms, metadata_terms, description_terms)" +
      " VALUES (?, 'greenhouse', ?, 'original', ?, '2026-12-11', '', '', '')",
  )
  const description = "💻 What You'll Do\nDesign web applications.\n" +
    "What You'll Bring\nExperience with SQL.\nWrite SQL queries.\nNice to have\nReact experience."
  for (const [id, title, active] of [
    ["a", "Frontend Developer", 1], ["b", "Software Engineer", 1], ["c", "Design Lead", 0],
  ] as const) {
    const previousAnalysis = {version: 1, duties: [], required_qualifications: [], preferred_qualifications: []}
    const text = id === "b" ? description + "\nFamiliarity with SQL is a plus." : description
    insert.run(id, active, JSON.stringify({id, title, description: text, analysis: previousAnalysis, source: "greenhouse", url: "https://example.org/" + id}))
  }
  const db = adapter(sqlite)
  assert.equal(await backfillJobAnalysis(db, now, 2), 2)
  assert.equal(await backfillJobAnalysis(db, now, 2), 1)
  assert.equal(await backfillJobAnalysis(db, now, 2), 0)
  const archived = sqlite.prepare("SELECT active, doc, input_hash FROM jobs WHERE id = 'c'").get()
  assert.equal(archived?.active, 0)
  assert.equal(archived?.input_hash, "original")
  assert.deepEqual(JSON.parse(String(archived?.doc)).analysis.duties, ["Design web applications."])

  const results = await (await search(db, new URLSearchParams("source=greenhouse"), now)).json()
  assert.equal(results.jobs.length, 2)
  assert.deepEqual(results.jobs[0].analysis.required_qualifications, ["Experience with SQL.", "Write SQL queries."])
  assert.deepEqual(results.jobs[0].analysis.preferred_qualifications, ["React experience."])
  const recent = await (await insights(db, new URLSearchParams("search_key=search&source=greenhouse"), now)).json()
  const { responsibilities, required_qualifications, preferred_qualifications } = recent.days[0].payload
  assert.equal(responsibilities["build-and-operate-services"].posts, 2)
  assert.deepEqual(required_qualifications, {
    sql: {
      posts: 2,
      examples: ["a", "b"].map(id => ({
        posting_id: id, excerpt: "Experience with SQL.", source_url: "https://example.org/" + id,
      })),
    },
  })
  assert.equal(preferred_qualifications.react.posts, 2)
  assert.deepEqual(preferred_qualifications.sql, {
    posts: 1,
    examples: [{ posting_id: "b", excerpt: "Familiarity with SQL is a plus.", source_url: "https://example.org/b" }],
  })
  const legacy = await (await insights(db, new URLSearchParams("search_key=software-engineer"), now)).json()
  assert.equal(legacy.days[0].payload.total_posts, 1)
  assert.equal(legacy.days[0].payload.required_qualifications.sql.posts, 1)
})

function adapter(sqlite: DatabaseSync): Database {
  const query = (sql: string, values: SQLValue[] = []): Statement => ({
    bind: (...next) => query(sql, next),
    first: async <T>() => (sqlite.prepare(sql).get(...values) ?? null) as T | null,
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...values) as T[] }),
    run: async () => sqlite.prepare(sql).run(...values),
  })
  return { prepare: query, batch: <T>(statements: Statement[]) => Promise.all(statements.map((statement) => statement.all<T>())) }
}

test("Fungsi.id refresh uses public MCP and preserves the last batch on tool errors", async () => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const db = adapter(sqlite)
  const now = Date.parse("2026-12-12T01:01:00Z")
  const feed = scheduledFeed(indonesiaCron, now)
  assert.equal(feed?.source, "fungsi-id")
  assert.equal(scheduledFeed(refreshCron, now)?.source, "greenhouse")
  const methods: string[] = []
  let broken = false
  const mcp: typeof fetch = async (url, init) => {
    assert.equal(url, "https://api.fungsi.id/mcp")
    assert.equal(init?.method, "POST")
    const headers = new Headers(init?.headers)
    assert.equal(headers.get("Authorization"), null)
    assert.equal(headers.get("Accept"), "application/json, text/event-stream")
    const request = JSON.parse(String(init?.body))
    methods.push(request.method)
    if (request.method === "initialize") {
      return Response.json({ id: 1, result: { protocolVersion: "2025-06-18" } })
    }
    assert.equal(headers.get("MCP-Protocol-Version"), "2025-06-18")
    if (request.method === "notifications/initialized") return new Response(null, { status: 202 })
    assert.deepEqual(request.params, { name: "search_jobs", arguments: { page: 1 } })
    const job = { slug: "engineer", title: "Software Engineer", company: "Acme", city: "Surabaya",
      province: "Jawa Timur", type: "Full time", remote: true, categories: ["Software"], status: "open",
      published: "2026-12-11", url: "https://fungsi.id/engineer" }
    const result = broken ? { isError: true } : { content: [{ type: "text", text: JSON.stringify({
      jobs: [job, { ...job, slug: "closed", status: "closed" }],
    }) }] }
    return Response.json({ id: 2, result })
  }
  await refreshFeed(db, feed, mcp, now)
  await refreshFeed(db, feed, mcp, now + 6 * 60_000)
  assert.deepEqual(methods, ["initialize", "notifications/initialized", "tools/call"])
  const params = new URLSearchParams("source=fungsi-id&location=indonesia")
  const first = await (await search(db, params, now)).json()
  assert.equal(first.pagination.total, 1)
  assert.equal(first.jobs[0].url, "https://fungsi.id/engineer")
  const daily = await (await insights(db, new URLSearchParams("search_key=all"))).json()
  assert.deepEqual(daily.days[0].payload.function_counts, { Technology: 1 })
  assert.equal(await backfillMarket(db), 0)
  assert.equal(first.jobs[0].location, "Surabaya, Jawa Timur, Indonesia")
  assert.equal(first.jobs[0].workplace_type, "remote")
  assert.equal(first.jobs[0].published_at, "2026-12-11T00:00:00Z")

  broken = true
  const later = now + 3_600_000
  await assert.rejects(refreshFeed(db, feed, mcp, later), /unsuccessful response/)
  const stale = await (await search(db, params, later)).json()
  assert.equal(stale.pagination.total, 1)
  assert.equal(stale.sources[0].status, "stale")
})

test("platform selection filters jobs and insights and leaves the catalog available", async () => {
  const sqlite = new DatabaseSync(":memory:")
  try {
    for (const migration of ["0001_jobs.sql", "0002_add_job_sources.sql", "0003_market.sql"]) {
      sqlite.exec(readFileSync(new URL("../../cloudflare/migrations/" + migration, import.meta.url), "utf8"))
    }
    const now = Date.parse("2026-12-11T12:00:00Z")
    sqlite.prepare("UPDATE feed_state SET last_success = ?").run(now)
    const insert = sqlite.prepare(`INSERT INTO jobs (id, source, input_hash, doc, post_date, title_terms, metadata_terms, description_terms)
      VALUES (?, ?, '', ?, '2026-12-11', '', '', '')`)
    for (const source of ["greenhouse", "jobicy", "himalayas"]) insert.run(source, source, JSON.stringify({ id: source }))
    const db = adapter(sqlite)
    const selection = "source=jobicy&source=himalayas&source=jobicy"
    const jobs = await (await search(db, new URLSearchParams(selection + "&page_size=1&page=2"), now)).json()
    assert.equal(jobs.pagination.total, 2)
    assert.deepEqual(jobs.jobs.map(({ id }: { id: string }) => id), ["jobicy"])
    assert.deepEqual(jobs.sources.map(({ source }: { source: string }) => source), ["himalayas", "jobicy"])
    const recent = await (await insights(db, new URLSearchParams("search_key=search&" + selection), now)).json()
    assert.equal(recent.days[0].payload.total_posts, 2)
    await assert.rejects(search(db, new URLSearchParams(selection + "&source=disabled"), now), QueryError)
    const { platforms } = await listPlatforms().json()
    assert(platforms.some(({ id }: { id: string }) => id === "greenhouse"))
  } finally {
    sqlite.close()
  }
})

test("filters jobs by posting experience and location before pagination", async () => {
  const sqlite = new DatabaseSync(":memory:")
  try {
    migrate(sqlite)
    sqlite.exec("UPDATE feed_state SET last_success = 1000")
    const insert = sqlite.prepare(`INSERT INTO jobs
      (id, source, input_hash, doc, title_terms, metadata_terms, description_terms, minimum_months)
      VALUES (?, 'greenhouse', '', ?, ?, '', '', ?)`)
    const jobs = [
      { id: "intern", title: "Engineering Intern", location: "Jakarta", months: null },
      { id: "two", title: "Engineer", location: "Indonesia", months: 24 },
      { id: "four", title: "Engineer", location: "London, UK", months: 48 },
      { id: "six", title: "Engineer", location: "Remote", eligible_countries: ["ID", "SG"], months: 72 },
      { id: "seven", title: "Engineer", location: "Paris, France", months: 84 },
      { id: "zero", title: "Internal Engineer", location: "Worldwide", months: 0 },
      { id: "structured", title: "Software Engineer", location: "Berlin", employment_type: "Paid internship", months: null },
      { id: "anywhere-europe", title: "Engineer", location: "Anywhere in Europe", months: null },
    ]
    for (const job of jobs) insert.run(job.id, JSON.stringify(job), indexTerms(job.title), job.months)
    sqlite.exec("UPDATE jobs SET workplace = CASE id WHEN 'intern' THEN 'remote' WHEN 'seven' THEN 'hybrid' ELSE 'onsite' END")

    const db = adapter(sqlite)

    for (const [filters, ids, total] of [
      ["workplace_type=remote&workplace_type=hybrid&location=indonesia&location=europe&job_experience=internship&job_experience=over-4", ["intern", "seven"], 2],
      ["location=indonesia&location=asia&job_experience=over-2&job_experience=over-4", ["six"], 1],
      ["location=asia&job_experience=over-2", ["six"], 1],
      ["location=indonesia&job_experience=over-6", [], 0],
      ["location=indonesia&page_size=1&page=2", ["six"], 3],
      ["location=europe&job_experience=over-4", ["seven"], 1],
      ["location=worldwide&job_experience=none", ["zero"], 1],
      ["location=worldwide", ["zero"], 1],
      ["job_experience=internship", ["intern", "structured"], 2],
    ] as const) {
      const result = await (await search(db, new URLSearchParams(filters), 1000)).json()
      assert.deepEqual(result.jobs.map(({ id }: { id: string }) => id), ids, filters)
      assert.equal(result.pagination.total, total, filters)
    }
    await assert.rejects(search(db, new URLSearchParams("location=asia&location=unknown"), 1000), QueryError)
    await assert.rejects(search(db, new URLSearchParams("job_experience=unknown"), 1000), QueryError)
  } finally {
    sqlite.close()
  }
})

test("recency uses the latest source timestamp before counting, sorting, and paging", async () => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const now = Date.parse("2026-04-15T12:00:00Z")
  sqlite.prepare("UPDATE feed_state SET last_success = ?").run(now)
  const insert = sqlite.prepare(`INSERT INTO jobs (id,source,input_hash,doc,post_date,published_ms,title_terms,metadata_terms,description_terms)
    VALUES (?, 'greenhouse', '', ?, ?, ?, '', '', '')`)
  for (const [id, published_at, updated_at] of [
    ["refreshed", "2026-03-01T18:00:00Z", "2026-04-15T11:00:00Z"],
    ["update-only", null, "2026-04-15T10:00:00Z"],
    ["exact-24h", "2026-04-14T12:00:00Z"],
    ["before-24h", "2026-04-14T11:59:59.999Z", "2026-04-10T12:00:00Z"],
    ["monday", "2026-04-13T00:00:00Z"],
    ["sunday", "2026-04-12T23:59:59Z"],
    ["month-start", "2026-04-01T00:00:00Z"],
    ["last-month", "2026-03-31T23:59:59Z"],
    ["future", "2026-04-15T12:00:00.001Z"],
    ["unknown", null],
  ] as const) {
    insert.run(id, JSON.stringify({ id, published_at, updated_at }), published_at?.slice(0, 10) ?? null, published_at ? Date.parse(published_at) : null)
  }
  const db = adapter(sqlite)
  const getJobs = async (query: string) => (await (await search(db, new URLSearchParams(query), now)).json())
  const ids = (result: { jobs: { id: string }[] }) => result.jobs.map(job => job.id)
  assert.deepEqual(ids(await getJobs("recency=24h")), ["refreshed", "update-only", "exact-24h"])
  assert.deepEqual(ids(await getJobs("recency=week")), ["refreshed", "update-only", "exact-24h", "before-24h", "monday"])
  assert.deepEqual(ids(await getJobs("recency=month")), ["refreshed", "update-only", "exact-24h", "before-24h", "monday", "sunday", "month-start"])
  assert.deepEqual(ids(await getJobs("recency=24h&posted_from=2026-04-01")), ["exact-24h"])
  const lastPage = await getJobs("recency=24h&page_size=1&page=3")
  assert.equal(lastPage.pagination.total, 3)
  assert.deepEqual(ids(lastPage), ["exact-24h"])
  await assert.rejects(getJobs("recency=year"), /recency/)
  const recent = await (await insights(db, new URLSearchParams("search_key=search&recency=24h&posted_from=2026-04-01"), now)).json()
  assert.deepEqual(recent.days.map((day: { post_date: string; payload: { total_posts: number } }) =>
    [day.post_date, day.payload.total_posts]), [["2026-04-15", 2], ["2026-04-14", 1]])
})

test("search insights aggregate every matching posting and reuse saved signals", async () => {
  const sqlite = new DatabaseSync(":memory:")
  try {
    migrate(sqlite)
    sqlite.exec("UPDATE feed_state SET last_success = 1000")
    const insert = sqlite.prepare(`INSERT INTO jobs
      (id, source, active, input_hash, doc, post_date, workplace, title_terms, metadata_terms, description_terms, observation)
      VALUES (?, 'greenhouse', ?, '', ?, ?, ?, ?, '', '', ?)`)
    const observation = JSON.stringify({
      has_description: true, has_responsibility_candidates: true, skills: ["python"],
      responsibilities: {"build-and-operate-services": "Build and maintain APIs."}, source_url: "https://example.com/job",
    })
    for (const [id, role, day, workplace, active, signal] of [
      ["a", "Software Engineer", "2026-12-10", "remote", 1, observation],
      ["b", "Engineer", "2026-12-10", "remote", 1, null],
      ["c", "Engineer", "2026-12-11", "remote", 1, null],
      ["d", "Engineer", "2026-12-10", "onsite", 1, null],
      ["e", "Engineer", "2026-12-10", "remote", 0, observation],
      ["f", "Engineer", "2026-11-01", "remote", 1, observation],
    ] as const) {
      insert.run(id, active, JSON.stringify({ location: "Jakarta", title: role, company: "Tesla Inc" }), day, workplace, indexTerms(role), signal)
    }
    const db = adapter(sqlite)
    await backfillMarket(db)
    const now = Date.parse("2026-12-11T12:00:00Z")
    const result = await (await insights(db, new URLSearchParams(
      "search_key=search&q=engineer&workplace_type=remote&location=indonesia&page=2&page_size=1",
    ), now)).json()
    assert.equal(result.pagination.total, 2)
    assert.deepEqual(result.days.map(({ post_date }: { post_date: string }) => post_date), ["2026-12-10"])
    const day = result.days[0].payload
    assert.equal(day.total_posts, 2)
    assert.deepEqual(day.function_counts, { Technology: 1, Engineering: 1 })
    assert.deepEqual(day.industry_counts, { "Automotive & EV": 2 })
    assert.equal(day.posts_with_description, 1)
    assert.deepEqual(day.skill_counts, { python: 1 })
    assert.equal(day.responsibilities["build-and-operate-services"].examples[0].posting_id, "a")
    const first = await (await insights(db, new URLSearchParams("search_key=search&q=engineer&workplace_type=remote&location=indonesia&page_size=1"), now)).json()
    assert.equal(first.days[0].payload.posts_with_description, 0)
    assert.deepEqual(first.days[0].payload.skill_counts, {})
    assert.deepEqual(first.days[0].payload.responsibilities, {})
  } finally {
    sqlite.close()
  }
})

test("JSearch uses one three-page Indonesian snapshot per 12 hours and honors Retry-After", async (t) => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const db = adapter(sqlite)
  const worker = (await import("./index.ts")).default
  const env = { DB: db, ASSETS: { fetch: async () => new Response() } }
  const enabled = { ...env, OPENWEBNINJA_API_KEY: "test-key" }
  const now = Date.parse("2026-12-12T01:02:00Z")
  const hour = 3_600_000
  const catalog = new Request("https://example.org/api/jobs/sources")
  assert.doesNotMatch(await (await worker.fetch(catalog, env)).text(), /jsearch/)
  assert.match(await (await worker.fetch(catalog, enabled)).text(), /JSearch Indonesia/)
  const job = { job_id: "abc", job_title: "Software Engineer", employer_name: "Example",
    job_apply_link: "https://example.org/apply", job_location: "Jakarta", job_country: "ID",
    job_highlights: { Responsibilities: ["Build web services", "Review code"], Qualifications: ["Python"], Benefits: ["Mentor engineers"] },
    job_is_remote: true, job_description: "Build web services", job_salary_string: "Rp 10 juta",
    job_posted_at_datetime_utc: "2026-12-11T00:00:00.000Z" }
  let limited = false
  const vendor = t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input)
    assert.equal(url.origin + url.pathname, "https://api.openwebninja.com/jsearch/search-v2")
    assert.equal(url.searchParams.get("country"), "id")
    assert.match(url.searchParams.get("query")!, /Indonesia/)
    assert.equal(url.searchParams.get("num_pages"), "3")
    assert.equal(new Headers(init.headers).get("X-API-Key"), "test-key")
    assert.equal(init.redirect, "error")
    if (limited) return new Response(null, { status: 429, headers: { "Retry-After": "86400" } })
    return Response.json({ status: "OK", data: { jobs: [job, job, { ...job, job_id: "foreign", job_country: "US" }] } })
  })
  await refreshFeed(db, jsearch, fetch, now)
  assert.equal(vendor.mock.callCount(), 0)
  const run = (hours: number) => refreshFeed(db, jsearch, fetch, now + hours * hour, enabled)
  await run(0)
  await run(11)
  const params = new URLSearchParams("source=jsearch&location=indonesia")
  const result = await (await search(db, params, now)).json()
  assert.equal(result.pagination.total, 1)
  assert.equal(result.jobs[0].url, job.job_apply_link)
  assert.deepEqual(result.jobs[0].analysis.duties, ["Review code", "Build web services"])
  assert.deepEqual(result.jobs[0].analysis.required_qualifications, ["Python"])
  assert.equal(result.jobs[0].location, "Jakarta, Indonesia")
  assert.equal(result.jobs[0].salary.text, "Rp 10 juta")
  assert.equal(result.jobs[0].workplace_type, "remote")
  assert.equal(vendor.mock.callCount(), 1)
  limited = true
  await assert.rejects(run(12), /HTTP 429/)
  await run(24)
  assert.equal(vendor.mock.callCount(), 2)
  const stale = await (await search(db, params, now + 13 * hour)).json()
  assert.equal(stale.sources[0].status, "stale")
  assert.equal(stale.pagination.total, 1)
})

test("Jooble only posts once per hour and serves the cached Indonesian listings after a 429", async t => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const db = adapter(sqlite)
  const worker = (await import("./index.ts")).default
  const env = { DB: db, ASSETS: { fetch: async () => new Response() }, OPENWEBNINJA_API_KEY: "other-key" }
  const enabled = { ...env, JOOBLE_API_KEY: "sample/key" }
  const now = Date.parse("2026-12-12T01:07:00Z")
  const cron = indonesiaCron
  const catalog = new Request("https://example.org/api/jobs/sources")
  assert.doesNotMatch(await (await worker.fetch(catalog, env)).text(), /jooble/)
  assert.match(await (await worker.fetch(catalog, enabled)).text(), /Jooble Indonesia/)
  let limited = false
  const vendor = t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    assert.equal(input, "https://id.jooble.org/api/sample%2Fkey")
    assert.equal(init.method, "POST")
    assert.equal(init.redirect, "error")
    assert.equal(new Headers(init.headers).get("Content-Type"), "application/json")
    assert.deepEqual(JSON.parse(String(init.body)), { keywords: "software engineer", location: "Indonesia" })
    if (limited) return new Response(null, { status: 429, headers: { "Retry-After": "7200" } })
    return Response.json({ jobs: [{ id: 42, title: "Software Engineer", company: "Example",
      link: "https://id.jooble.org/jdp/42", location: "Jakarta", salary: "Rp10.000.000",
      snippet: "Build <b>Go</b> services", updated: "2026-12-11T00:00:00Z" }] })
  })
  await worker.scheduled({ cron, scheduledTime: now }, env)
  assert.equal(vendor.mock.callCount(), 0)
  const run = (minutes: number) => worker.scheduled({ cron, scheduledTime: now + minutes * 60_000 }, enabled)
  await Promise.all([run(0), run(0)])
  await run(48)
  const params = new URLSearchParams("source=jooble&location=indonesia")
  const result = await (await search(db, params, now)).json()
  assert.equal(result.pagination.total, 1)
  assert.equal(result.jobs[0].id, "jooble:42")
  assert.equal(result.jobs[0].location, "Jakarta, Indonesia")
  assert.equal(result.jobs[0].description, "Build Go services")
  assert.equal(result.jobs[0].published_at, undefined)
  assert.equal(result.jobs[0].updated_at, "2026-12-11T00:00:00Z")
  assert.equal(vendor.mock.callCount(), 1)
  limited = true
  await assert.rejects(run(60), /HTTP 429/)
  await run(120)
  assert.equal(vendor.mock.callCount(), 2)
  const stale = await (await search(db, params, now + 7_200_000)).json()
  assert.equal(stale.sources[0].status, "stale")
  assert.equal(stale.pagination.total, 1)
})

test("all jobs groups title variants once and separates skills by role and date", async () => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const insert = sqlite.prepare(`INSERT INTO jobs
    (id, source, input_hash, doc, post_date, title_terms, metadata_terms, description_terms)
    VALUES (?, 'greenhouse', '', ?, ?, '', '', '')`)
  for (const [title, description, day = "2026-12-10"] of [
    ["Senior Software Engineer", "Python, Python, SQL"],
    ["SWE II", "Python"],
    ["Software Developer @ Data Analyst", ""],
    ["Software Engineer - Back-end", "Go programming"],
    ["Backend Developer", "Docker"],
    ["Data Analyst", "Excel and SQL"],
    ["Unknown", "Python"],
    ["Software Engineer", "AWS", "2026-12-09"],
  ]) insert.run(title, JSON.stringify({ title, description, company: "NVIDIA Inc." }), day)
  const db = adapter(sqlite)
  assert.equal(await backfillMarket(db, 3), 3)
  assert.equal(await backfillMarket(db), 5)
  assert.equal(await backfillMarket(db), 0)
  const result = await (await insights(adapter(sqlite), new URLSearchParams("search_key=all&page_size=1"))).json()
  assert.equal(result.pagination.total, 2)
  assert.equal(result.days[0].payload.total_posts, 7)
  assert.deepEqual(result.days[0].payload.industry_counts, { Semiconductors: 7 })
  assert.deepEqual(result.days[0].payload.function_counts, { Technology: 5, "Data & AI": 1, Unknown: 1 })
  assert.equal(result.days[0].payload.classified_posts, 7)
  assert.deepEqual(result.days[0].payload.roles, {
    "Software Engineer": { posts: 3, analyzed: 2, skill_counts: { python: 2, sql: 1 } },
    "Backend Developer": { posts: 2, analyzed: 2, skill_counts: { go: 1, docker: 1 } },
    "Data Analyst": { posts: 1, analyzed: 1, skill_counts: { Excel: 1, sql: 1 } },
  })
})

test("engineering manager skills count hiring evidence without counting applicant recruitment", async () => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const db = adapter(sqlite)
  const title = "Engineering Manager"
  const insert = sqlite.prepare(`INSERT INTO jobs (id,source,input_hash,doc,post_date,title_terms,metadata_terms,description_terms)
    VALUES (?, 'greenhouse', '', ?, '2026-12-10', '', '', '')`)
  const staleSignal = JSON.stringify({ name: title, analyzed: true, skills: ["java", "Recruitment"] })
  const cache = sqlite.prepare(`INSERT INTO job_classifications (job_id,input_hash,mapping_version,job_function,role_signal)
    VALUES (?, '', ?, 'Technology', ?)`)
  for (const [id, description] of [
    ["process", "What you'll do\nLead a team building Java services.\nRecruitment process\nOur recruitment team will contact applicants."],
    ["hiring", "Responsibilities\nHire and mentor engineers.\nRequirements\nExperience with Java."],
    ["experience", "Minimum qualifications\nExperience with technical recruitment.\nExperience with Java."],
  ]) {
    insert.run(id, JSON.stringify({ id, title, description }))
    cache.run(id, marketVersion, staleSignal)
  }
  const getRole = async () => (await (await insights(db, new URLSearchParams("search_key=all"))).json())
    .days[0].payload.roles[title]
  assert.deepEqual(await getRole(), { posts: 3, analyzed: 3, skill_counts: { java: 3 } })
  assert.equal(await backfillMarket(db), 3)
  assert.equal(await backfillMarket(db), 0)
  assert.deepEqual(await getRole(), { posts: 3, analyzed: 3, skill_counts: { java: 3, Recruitment: 2 } })
})

test("market rules use employer evidence independently of title and skills", () => {
  const job = { id: "a", title: "Analis Data", source_id: "a", source: "jobicy" as const, url: "", company: "PT. Bank Central Asia Tbk." }
  assert.equal(classify(job, "").company_id, "bca")
  assert.equal(classify(job, "").job_function, "Data & AI")
  assert.equal(classify({ ...job, title: "Staf Media Sosial" }, "").job_function, "Social Media")
  assert.equal(classify({ ...job, title: "Staf", tags: ["Marketing"] }, "").job_function, "Marketing")
  assert.equal(classify({ ...job, company_industry: "energy" }, "").industry, "Energy")
  const other = { ...job, company: "Shell Services", description: "We are a banking company" }
  assert.equal(classify(other, "").industry, "Unknown")
  assert.equal(classify({ ...other, company_description: other.description }, "").industry, "Banking")
})

test("historical batches distinguish pending, unknown, and conflicting employer data", async () => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const db = adapter(sqlite)
  const insert = sqlite.prepare(`INSERT INTO jobs
    (id,source,input_hash,doc,post_date,title_terms,metadata_terms,description_terms)
    VALUES (?, 'greenhouse', '', ?, '2026-12-10', '', '', '')`)
  for (const [index, industry] of ["Software", "Banking", undefined].entries()) {
    insert.run(String(index), JSON.stringify({ title: "Unlisted", company: "Example", company_industry: industry }))
  }
  const getDay = async () => (await (await insights(db, new URLSearchParams("search_key=all"))).json()).days[0].payload
  await backfillMarket(db, 1)
  assert.equal((await getDay()).classified_posts, 1)
  await backfillMarket(db)
  assert.deepEqual((await getDay()).industry_counts, { Unknown: 3 })
  sqlite.exec("UPDATE job_classifications SET mapping_version=0; UPDATE company_industries SET mapping_version=0")
  assert.equal((await getDay()).classified_posts, 0)
  assert.equal(await backfillMarket(db), 3)
  assert.deepEqual((await getDay()).function_counts, { Unknown: 3 })
})

test("market coverage reconciles after 5197 historical postings including inactive listings", async () => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const db = adapter(sqlite)
  sqlite.exec(`WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<5197)
    INSERT INTO jobs (id,source,input_hash,active,doc,post_date,title_terms,metadata_terms,description_terms)
    SELECT n, 'greenhouse', '', n%2, json_object('title', CASE WHEN n%4<2 THEN 'Software Engineer' ELSE 'Accountant' END,
      'company','Intel Corporation','description','SQL and Python'), date('2026-12-13','-' || (n%30) || ' days'), '', '', '' FROM ids`)
  for (let batch = 0; batch < 52; batch++) assert.equal(await backfillMarket(db), batch === 51 ? 97 : 100)
  assert.equal(await backfillMarket(db), 0)
  const { days } = await (await insights(db, new URLSearchParams("search_key=all&page_size=30"))).json()
  let total = 0
  for (const { payload } of days) {
    total += payload.classified_posts
    assert.equal(payload.industry_counts.Semiconductors, payload.total_posts)
    assert.equal(payload.function_counts.Technology + payload.function_counts.Finance, payload.total_posts)
    assert.equal(payload.roles["Software Engineer"].skill_counts.python, payload.function_counts.Technology)
  }
  assert.equal(total, 5197)
})

test("before migration the dashboard retains legacy roles and reports pending classifications", async () => {
  using sqlite = new DatabaseSync(":memory:")
  sqlite.exec(readFileSync(new URL("../../cloudflare/migrations/0001_jobs.sql", import.meta.url), "utf8"))
  sqlite.exec(`INSERT INTO jobs(id,source,input_hash,doc,post_date,title_terms,metadata_terms,description_terms)
    VALUES ('a','greenhouse','','{"roleSignals":{"name":"Accountant","analyzed":true,"skills":[]}}','2026-12-10','','','')`)
  const db = adapter(sqlite)
  assert.equal(await backfillMarket(db), 0)
  const { days } = await (await insights(db, new URLSearchParams("search_key=all"))).json()
  assert.equal(days[0].payload.roles.Accountant.posts, 1)
  assert.equal(days[0].payload.classified_posts, 0)
})

test("daily insights count each theme per job and preserve experience and degree evidence", async () => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const db = adapter(sqlite)
  const now = Date.parse("2026-12-12T01:00:00Z")
  sqlite.prepare("UPDATE feed_state SET last_success = ?").run(now)
  const insert = sqlite.prepare(`INSERT INTO jobs (id, source, input_hash, doc, post_date, title_terms, metadata_terms, description_terms)
    VALUES (?, 'greenhouse', 'original', ?, '2026-12-11', '', '', '')`)
  const description = [
    "Your impact", "Review pull requests.", "Perform code reviews.", "Create RESTful endpoints.",
    "Requirements", "3 years of experience.", "Bachelor’s degree.", "Experience with PGSQL and PostgreSQL.",
    "Preferred qualifications", "Master's degree.", "8 years of experience.", "React JS.",
  ].join("\n")
  for (const [id, text] of [["a", description], ["b", "Requirements\nNo degree required.\n7 years of experience with Python."]]) {
    insert.run(id, JSON.stringify({ id, title: "Software Engineer", description: text, source: "greenhouse", url: "https://example.org/" + id }))
  }
  assert.equal(await backfillJobAnalysis(db, now), 2)
  assert.equal(await backfillJobAnalysis(db, now), 0)
  for (const query of ["search_key=search&source=greenhouse", "search_key=software-engineer"]) {
    const day = (await (await insights(db, new URLSearchParams(query), now)).json()).days[0].payload
    assert.equal(day.posts_with_responsibility_candidates, 1)
    assert.equal(day.posts_matching_tracked_themes, 1)
    assert.equal(day.responsibilities["code-review"].posts, 1)
    assert.equal(day.responsibilities["build-and-operate-services"].posts, 1)
    assert.deepEqual(Object.keys(day.experience), ["three"])
    assert.equal(day.experience.three.examples[0].excerpt, "3 years of experience.")
    assert.deepEqual(Object.keys(day.required_education), ["bachelor"])
    assert.equal(day.preferred_education.master.posts, 1)
    assert.equal(day.skill_counts.postgresql, 1)
    assert.equal(day.required_qualifications.postgresql.posts, 1)
    assert.equal(day.preferred_qualifications.react.posts, 1)
  }
})

test("backfill preserves structured experience and repairs preferred minimums in filters", async () => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const insert = sqlite.prepare(`INSERT INTO jobs (id, source, input_hash, doc, minimum_months, title_terms, metadata_terms, description_terms)
    VALUES (?, 'greenhouse', 'original', ?, ?, '', '', '')`)
  for (const source of ["structured", "description"]) {
    const months = source === "structured" ? 18 : 60
    const experience = { minimum_required_months: months, requirements: [
      { source, scope: "overall", level: "required", min_months: months, evidence: "experienceRequirements" },
    ] }
    insert.run(source, JSON.stringify({ title: "Engineer", experience, description: "Preferred experience\n5 years of experience" }), months)
  }
  await backfillJobAnalysis(adapter(sqlite))
  const rows = sqlite.prepare("SELECT minimum_months, observation FROM jobs ORDER BY id").all()
  assert.equal(rows[0].minimum_months, null)
  assert.deepEqual(JSON.parse(String(rows[0].observation)).experience, {})
  assert.equal(rows[1].minimum_months, 18)
  assert.deepEqual(JSON.parse(String(rows[1].observation)).experience, { one: "Employer minimum of 18 months" })
})

test("intelligence compares complete UTC windows, counts distinct pairs and excludes unclear levels", async () => {
  using sqlite = new DatabaseSync(":memory:")
  migrate(sqlite)
  const db = adapter(sqlite)
  const now = Date.parse("2026-12-01T10:00:00Z")
  const insert = sqlite.prepare(`INSERT INTO jobs (id, source, input_hash, doc, post_date, title_terms, metadata_terms, description_terms)
    VALUES (?, 'greenhouse', 'hash', ?, ?, '', '', '')`)
  for (const [title, date, description] of [
    ["Senior Software Engineer", "2026-11-30", "Requirements: Python, Python, SQL. Responsibilities: Review code."],
    ["Junior Software Engineer", "2026-11-03", "Build APIs with Python."],
    ["Software Engineer", "2026-11-30", "SQL"],
    ["Mid-level Software Engineer", "2026-11-02", "Review pull requests."],
    ["Staff Software Engineer", "2026-12-01", "Go language"],
    ["Data Analyst", "2026-11-05", "SQL and Python"],
  ]) {
    insert.run(title, JSON.stringify({ title, description, id: title, source: "greenhouse", url: "https://example.org" }), date)
  }
  await backfillJobAnalysis(db, now)
  await backfillMarket(db)
  const get = (weeks: string) => insights(db, new URLSearchParams({search_key:"intelligence", role:"Software Engineer",weeks}), now)
  await assert.rejects(get("7"), QueryError)
  const result = await (await get("4")).json()
  assert.equal(result.current.posts, 3)
  assert.equal(result.previous.posts, 1)
  assert.equal(result.previous.duties["code-review"], 1)
  assert.equal(result.current.skills.python, 2)
  assert.deepEqual(result.weekly.map((w: {posts:number})=>w.posts),[1,0,0,2])
  assert.equal(result.levels.Senior.posts, 1)
  assert.equal(result.levels.Junior.posts, 1)
  assert.equal(result.levels["Mid-level"].posts, 0)
  assert.equal(result.pairs.python.sql, 1)
  assert.equal(result.pairs.sql.python, 1)
  assert.deepEqual(result.quality,{observed:3,duties:2,qualifications:1,matched:2})
  assert.equal((await (await get("8")).json()).current.posts,4)
})

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"

import { listPlatforms } from "./feeds.ts"
import { insights, QueryError, search } from "./routes.ts"
import { indexTerms } from "./terms.ts"
import type { Database, SQLValue, Statement } from "./types.ts"

function adapter(sqlite: DatabaseSync): Database {
  const query = (sql: string, values: SQLValue[] = []): Statement => ({
    bind: (...next) => query(sql, next),
    first: async <T>() => (sqlite.prepare(sql).get(...values) ?? null) as T | null,
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...values) as T[] }),
    run: async () => sqlite.prepare(sql).run(...values),
  })
  return { prepare: query, batch: <T>(statements: Statement[]) => Promise.all(statements.map((statement) => statement.all<T>())) }
}

test("platform selection filters jobs and insights and leaves the catalog available", async () => {
  const sqlite = new DatabaseSync(":memory:")
  try {
    for (const migration of ["0001_jobs.sql", "0002_add_job_sources.sql"]) {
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
    sqlite.exec(readFileSync(new URL("../../cloudflare/migrations/0001_jobs.sql", import.meta.url), "utf8"))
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

    const db = adapter(sqlite)

    for (const [filters, ids, total] of [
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
    await assert.rejects(search(db, new URLSearchParams("location=unknown"), 1000), QueryError)
    await assert.rejects(search(db, new URLSearchParams("job_experience=unknown"), 1000), QueryError)
  } finally {
    sqlite.close()
  }
})

test("search insights aggregate every matching posting and reuse saved signals", async () => {
  const sqlite = new DatabaseSync(":memory:")
  try {
    sqlite.exec(readFileSync(new URL("../../cloudflare/migrations/0001_jobs.sql", import.meta.url), "utf8"))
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
      insert.run(id, active, '{"location":"Jakarta"}', day, workplace, indexTerms(role), signal)
    }
    const db = adapter(sqlite)
    const now = Date.parse("2026-12-11T12:00:00Z")
    const result = await (await insights(db, new URLSearchParams(
      "search_key=search&q=engineer&workplace_type=remote&location=indonesia&page=2&page_size=1",
    ), now)).json()
    assert.equal(result.pagination.total, 2)
    assert.deepEqual(result.days.map(({ post_date }: { post_date: string }) => post_date), ["2026-12-10"])
    const day = result.days[0].payload
    assert.equal(day.total_posts, 2)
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

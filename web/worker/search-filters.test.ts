import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"

import { QueryError, search } from "./routes.ts"
import { indexTerms } from "./terms.ts"
import type { Database, SQLValue, Statement } from "./types.ts"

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

    const query = (sql: string, values: SQLValue[] = []): Statement => ({
      bind: (...next) => query(sql, next),
      first: async <T>() => (sqlite.prepare(sql).get(...values) ?? null) as T | null,
      all: async <T>() => ({ results: sqlite.prepare(sql).all(...values) as T[] }),
      run: async () => sqlite.prepare(sql).run(...values),
    })
    const db: Database = { prepare: query, batch: <T>(statements: Statement[]) => Promise.all(statements.map((statement) => statement.all<T>())) }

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

import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { discover } from "./discover.mjs"
import { analysisVersion } from "../web/shared/job-analysis-extractor.ts"

test("phrase discovery counts distinct current postings and excludes known themes", () => {
  using db = new DatabaseSync(":memory:")
  db.exec("CREATE TABLE jobs (id TEXT, active INTEGER, published_ms INTEGER, doc TEXT)")
  const insert = db.prepare("INSERT INTO jobs VALUES (?, ?, 1, ?)")
  const add = (id, duties, active = 1, version = analysisVersion) =>
    insert.run(id, active, JSON.stringify({ analysis: { duties, version } }))
  add("a", ["Build APIs", "Triage support tickets", "Triage support tickets"])
  add("b", ["Triage support tickets"])
  add("c", ["Build APIs"])
  add("d", ["Archive documents"])
  add("e", ["Archive documents"], 0)
  add("f", ["Archive documents"], 1, analysisVersion - 1)
  const { suggestions, ...coverage } = discover(db)
  assert.deepEqual(coverage, { postings: 4, candidates: 4, matched: 2, duties: 6, unmatched: 4 })
  assert.equal(suggestions.length, 3)
  assert.equal(suggestions.find(s => s.phrase === "triage support tickets").posts, 2)
  assert.equal(suggestions[0].score, (2 / 3) * (1 + Math.log(5 / 3)))
})

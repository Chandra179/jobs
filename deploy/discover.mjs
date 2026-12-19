import { DatabaseSync } from "node:sqlite"
import { analysisVersion } from "../web/shared/job-analysis-extractor.ts"
import { trackedDuty } from "../web/worker/signals.ts"
import { searchTokens } from "../web/worker/terms.ts"

const boundary = new Set("a an and as at by for from in of on or our the to will with you your dan di untuk yang".split(" "))

// Limit both documents and distinct terms per document. Enumerate longer
// phrases first and never form a phrase across two separate duties.
function phrases(clauses) {
  const terms = new Set()
  for (const clause of clauses) {
    const words = searchTokens(clause).slice(0, 40)
    for (let i = 0; i < words.length; i++) {
      if (boundary.has(words[i])) continue
      for (let n = 4; n >= 2; n--) {
        if (i + n > words.length || boundary.has(words[i + n - 1])) continue
        const phrase = words.slice(i, i + n).join(" ")
        if (phrase.length <= 80) terms.add(phrase)
        if (terms.size === 24) return terms
      }
    }
  }
  return terms
}

// Offline only. Aggregate normalized TF-IDF over postings so repeated
// boilerplate within one job cannot inflate document frequency.
export function discover(db) {
  const rows = db.prepare("SELECT id, json_extract(doc, '$.analysis.duties') AS duties " +
    "FROM jobs WHERE active=1 AND json_extract(doc, '$.analysis.version')=? " +
    "ORDER BY published_ms DESC, id LIMIT 2000")
  const counts = new Map()
  let postings = 0, candidates = 0, matched = 0, duties = 0, unmatched = 0
  for (const { id, duties: json } of rows.iterate(analysisVersion)) {
    postings++
    const quotes = JSON.parse(json) ?? []
    if (!quotes.length) continue
    candidates++
    duties += quotes.length
    const unknown = quotes.filter(quote => !trackedDuty(quote))
    unmatched += unknown.length
    if (unknown.length < quotes.length) matched++
    const terms = phrases(unknown)
    for (const phrase of terms) {
      const item = counts.get(phrase) ?? { phrase, posts: 0, tf: 0, example_id: id }
      item.posts++
      item.tf += 1 / terms.size
      counts.set(phrase, item)
    }
  }
  const suggestions = [...counts.values()].filter(item => item.posts >= 2)
    .map(({ phrase, posts, tf, example_id }) => ({
      phrase, posts, example_id, score: tf * (1 + Math.log((1 + candidates) / (1 + posts))),
    }))
    .sort((a, b) => b.score - a.score || b.posts - a.posts || a.phrase.localeCompare(b.phrase))
    .slice(0, 30)
  return { postings, candidates, matched, duties, unmatched, suggestions }
}

if (import.meta.main) {
  using db = new DatabaseSync(process.argv[2] ?? "/data/jobs.db", { readOnly: true })
  console.log(JSON.stringify(discover(db), null, 2))
}

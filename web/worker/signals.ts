import { descriptionBlocks } from "../shared/description-markup.ts"
import qualificationThemes from "../../server/internal/processor/qualification-themes.json" with { type: "json" }
import { extractJobAnalysis } from "../shared/job-analysis-extractor.ts"
import type { Posting } from "./types.ts"

export const skills: [string, RegExp][] = [
  ["aws", /\b(?:aws|amazon web services)\b/i],
  ["azure", /\b(?:microsoft )?azure\b/i],
  ["c#", /\bc#(?:$|[^\p{L}\p{N}_])/iu],
  ["c++", /\bc\+\+(?:$|[^\p{L}\p{N}_])/iu],
  ["docker", /\bdocker\b/i],
  ["google-cloud", /\b(?:gcp|google cloud(?: platform)?)\b/i],
  ["go", /\b(?:golang|go (?:programming|language)|(?:written in|experience (?:with|in)) go)\b/i],
  ["java", /\bjava\b/i],
  ["javascript", /\bjavascript\b/i],
  ["kafka", /\bkafka\b/i],
  ["kubernetes", /\b(?:kubernetes|k8s)\b/i],
  ["mysql", /\bmysql\b/i],
  ["postgresql", /\bpostgres(?:ql)?\b/i],
  ["python", /\bpython\b/i],
  ["react", /\bReact\b|\b[rR][eE][aA][cC][tT]\.?[jJ][sS]\b/],
  ["redis", /\bredis\b/i],
  ["sql", /\bsql\b/i],
  ["terraform", /\bterraform\b/i],
  ["typescript", /\btypescript\b/i],
]

const themes: [string, RegExp][] = [
  ["build-and-operate-services", /\b(?:design\w*|build\w*|develop\w*|maintain\w*|operat(?:e|es|ed|ing)|implement\w*|(?:weiter)?entwickl\w*|konzeption|bereitstell\w*)\b.{0,120}\b(?:apis?|services?|micro[- ]?services?|applications?|backend systems?|anwendungen|softwarelösungen)\b/i],
  ["improve-reliability", /\b(?:identif\w*|improv\w*|maintain\w*|ensur\w*|design\w*|resolv\w*|test\w*|debug\w*|sicherstell\w*|optim\w*|automat\w*|fehleranalyse)\b.{0,130}\b(?:reliability|quality|test\w*|incidents?|operational excellence|resilien\w*|fault tolerance|systemstabilität|stabilität|qualität\w*)\b/i],
  ["collaborate-across-teams", /\b(?:collaborat\w*|work\w*|partner\w*|zusammenarbeit|arbeite\w*)\b.{0,85}\b(?:designers?|product (?:managers?|teams?|management|partners?)|stakeholders?|cross[- ]functional|interdisciplinary|interdisziplinär\w*|fachabteilungen|produktmanagement)\b/i],
  ["mentor-and-lead-engineers", /\b(?:mentor\w*|coach\w*|guide\w*|anleit\w*)\b.{0,60}\b(?:engineers?|teammates?|team members?|colleagues?|entwickler\w*|kolleg\w*)\b/i],
]

const qualifications: [string, RegExp][] = [
  ...skills,
  ...qualificationThemes.map(([key, , pattern]): [string, RegExp] => [key, new RegExp(pattern, "iu")]),
]

function themeQuotes(clauses: string[], patterns: [string, RegExp][]) {
  const quotes: Record<string, string> = {}
  for (const clause of clauses) {
    for (const [key, pattern] of patterns) {
      if (quotes[key]) continue
      const match = pattern.exec(clause)
      if (match) quotes[key] = Array.from(clause).length <= 280
        ? clause : Array.from(clause.slice(match.index)).slice(0, 280).join("").trim()
    }
  }
  return quotes
}

export function observe(posting: Posting, blocks: string) {
  const text = blocks.includes("<") || blocks.includes("&lt;") ? descriptionBlocks(blocks) : blocks
  const analysis = posting.analysis ?? extractJobAnalysis(text)
  return {
    source_url: posting.url,
    has_description: text.trim() !== "",
    has_responsibility_candidates: analysis.duties.length > 0,
    legacy_software_engineer: /\b(?:software engineers?|swe)\b/i.test(posting.title?.split(" @ ")[0] ?? ""),
    skills: skills.filter(([, pattern]) => pattern.test(text)).map(([key]) => key),
    responsibilities: themeQuotes(analysis.duties, themes),
    required_qualifications: themeQuotes(analysis.required_qualifications, qualifications),
    preferred_qualifications: themeQuotes(analysis.preferred_qualifications, qualifications),
  }
}

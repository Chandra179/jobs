import responsibilityThemes from "../../server/internal/processor/responsibility-themes.json" with { type: "json" }
import educationThemes from "../../server/internal/processor/education-themes.json" with { type: "json" }
import { descriptionBlocks } from "../shared/description-markup.ts"
import qualificationThemes from "../../server/internal/processor/qualification-themes.json" with { type: "json" }
import { extractJobAnalysis } from "../shared/job-analysis-extractor.ts"
import type { Experience, Posting } from "./types.ts"

export const skills: [string, RegExp][] = [
  ["aws", /\b(?:aws|amazon web services)\b/i],
  ["azure", /\b(?:microsoft )?azure\b/i],
  ["c#", /\bc#(?:$|[^\p{L}\p{N}_])/iu],
  ["c++", /\bc\+\+(?:$|[^\p{L}\p{N}_])/iu],
  ["docker", /\bdocker\b/i],
  ["google-cloud", /\b(?:gcp|google cloud(?: platform)?)\b/i],
  ["go", /\b(?:golang|go (?:programming|language)|(?:written in|experience (?:with|in)) go)\b/i],
  ["java", /\bjava\b/i],
  ["javascript", /\b(?:javascript|ecmascript)\b/i],
  ["kafka", /\bkafka\b/i],
  ["kubernetes", /\b(?:kubernetes|k8s)\b/i],
  ["mysql", /\bmysql\b/i],
  ["postgresql", /\b(?:postgres(?:ql)?|pgsql)\b/i],
  ["python", /\bpython\b/i],
  ["react", /\bReact\b|\b[rR][eE][aA][cC][tT][. ]?[jJ][sS]\b/],
  ["redis", /\bredis\b/i],
  ["sql", /\bsql\b/i],
  ["terraform", /\bterraform\b/i],
  ["typescript", /\b(?:typescript|type script)\b/i],
]

function patterns(rules: string[][]): [string, RegExp][] {
  return rules.map(([key, , pattern]) => [key, new RegExp(pattern, "iu")])
}

const themes = patterns(responsibilityThemes)
const education = patterns(educationThemes)

export function trackedDuty(quote: string) {
  return themes.some(([, pattern]) => pattern.test(quote))
}

const qualifications: [string, RegExp][] = [
  ...skills,
  ...patterns(qualificationThemes),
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

function educationQuotes(clauses: string[]) {
  const quotes = themeQuotes(clauses.filter((line) => !/\b(?:no degree|degree (?:is )?not required)\b/i.test(line)), education)
  if (Object.keys(quotes).length > 1) delete quotes.degree
  return quotes
}

// One overall minimum per posting. A skill-specific or preferred duration
// must never increase the experience needed for the job as a whole.
function experienceQuotes(experience?: Experience): Record<string, string> {
  const months = experience?.minimum_required_months
  if (months === undefined) return {}
  const requirement = experience?.requirements?.find((r) =>
    r.level === "required" && r.scope === "overall" && r.min_months === months)
  const evidence = requirement?.source === "description" ? requirement.evidence : "Employer minimum of " + months + " months"
  const band = months === 0 ? "none" : months < 12 ? "under-one" : months < 36 ? "one" : months < 60 ? "three" : months < 96 ? "five" : "eight"
  return { [band]: Array.from(evidence).slice(0, 280).join("") }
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
    experience: experienceQuotes(posting.experience),
    required_education: educationQuotes(analysis.required_qualifications),
    preferred_education: educationQuotes(analysis.preferred_qualifications),
    responsibilities: themeQuotes(analysis.duties, themes),
    required_qualifications: themeQuotes(analysis.required_qualifications, qualifications),
    preferred_qualifications: themeQuotes(analysis.preferred_qualifications, qualifications),
  }
}

import rules from "../../server/internal/jobanalysis/rules.json" with { type: "json" }
import { descriptionBlocks, hasDescriptionMarkup } from "./description-markup.ts"
import type { JobAnalysis } from "./job-analysis.ts"

type Category = keyof typeof rules.headings
type Section = Category | "unlabelled" | "required_skills"

const canonical = (label: string) => label.toLowerCase().replaceAll("’", "'").replace(/[ \t]+/gu, " ")
const categories = new Map(Object.entries(rules.headings).flatMap(([category, labels]) =>
  labels.map((label) => [canonical(label), category as Category] as const)))
export function headingCategory(label: string) {
  return categories.get(canonical(label.replace(/[:：?？]$/u, "").trim()))
}

const heading = new RegExp([...categories.keys()].sort((a, b) => b.length - a.length)
  .map((label) => label.replaceAll(" ", "[ \\t]+").replaceAll("'", "['’]")).join("|"), "giu")
const leader = /^(?:[ \t#*_•▪■●‧・–—+【[\p{So}\p{Sk}-]|\uFE0F|\u200D)*(?:(?:\d+|[IVX]+)[.)、][ \t]*)?/u
const decoration = /^[ \t*_\]】|｜]*(?:[（(][^)）\n]{1,70}[)）][ \t*_]*)?/u
const action = new RegExp("^(?:" + rules.action + ")", "iu")
const required = new RegExp("^(?:" + rules.required + ")", "iu")
const preferred = new RegExp("^(?:" + rules.preferred + ")", "iu")
const preferredEnding = new RegExp(rules.preferred_ending, "iu")
const imperative = new RegExp(rules.imperative, "iu")
const explicitRequirement = new RegExp(rules.explicit_requirement, "iu")
const futureDuty = /^(?:in this role,? +)?you(?:['’]ll| will)\b/iu
const contact = /^(?:https?:\/\/|mailto:|(?:contact|phone|email|zalo|whatsapp|apply)\s*:)/iu
const ignore = new RegExp(rules.ignore, "iu")
const separators = /[.!?;][ \t]+|[。！？；][ \t]*/gu

export const analysisVersion = rules.version

function* segments(line: string, initial: Section): Generator<{ section: Section; content: string }> {
  let section = initial
  let start = 0
  for (const match of line.matchAll(heading)) {
    if (match.index < start) continue
    const end = match.index + match[0].length
    const before = line.slice(start, match.index)
    const suffix = decoration.exec(line.slice(end))?.[0] ?? ""
    const after = line.slice(end + suffix.length)
    const labelled = /^[:：?？]/u.test(after)
    const boundary = before.trim() === "" || /[.!?;:。！？；：/]\s*$/u.test(before)
    if (!boundary) continue
    if (!labelled && after && !/^[/／]/u.test(after)
      && !((suffix || match[0].toLowerCase().endsWith("achieve")) && /^[\p{Lu}\p{Nd}]/u.test(after))) continue
    yield { section, content: before }
    const name = canonical(match[0])
    const next = categories.get(name) ?? "unlabelled"
    if (next !== "skills") section = next
    else if (section === "required_qualifications" || section === "required_skills") section = "required_skills"
    else if (section !== "preferred_qualifications") section = "other"
    start = name === "your journey as a" && !labelled ? line.length : end + suffix.length + (labelled ? 1 : 0)
  }
  yield { section, content: line.slice(start) }
}

// Score evidence independently of the heading. Strong imperatives can outweigh
// a generic requirements heading. Leave ambiguous future statements unassigned.
function classify(section: Section, quote: string, content: string) {
  const w = rules.scoring
  const task = section !== "required_skills" && (action.test(quote) || action.test(content))
  if (section === "required_qualifications" && task && futureDuty.test(quote)) return
  const duty = (section === "duties" ? w.section : 0) + (task ? w.action : 0)
    + (task && imperative.test(content) ? w.imperative : 0)
  const explicit = explicitRequirement.test(quote)
  const need = (section === "required_qualifications" || section === "required_skills" ? w.section : 0)
    + (required.test(quote) || required.test(content) ? w.requirement : 0)
    + (explicit ? w.explicit_requirement : 0)
  const bonus = (section === "preferred_qualifications" ? w.section : 0)
    + (preferred.test(quote) || preferredEnding.test(quote) ? w.preference : 0)
  if (bonus && !explicit && (section === "preferred_qualifications" || bonus > duty)) return "preferred_qualifications"
  if (need > duty) return "required_qualifications"
  if (duty > need) return "duties"
}

export function extractJobAnalysis(text: string): JobAnalysis {
  const result: JobAnalysis = { version: analysisVersion, duties: [], required_qualifications: [], preferred_qualifications: [] }
  const explicitDuties: string[] = []
  const seen = new Set<string>()
  let section: Section = "unlabelled"

  function readQuote(raw: string) {
    const quote = raw.trim().replace(leader, "").replace(/[*_]+$/u, "").trim()
    if (section === "other" || contact.test(quote) || ignore.test(quote) || !/\p{L}/u.test(quote)) return
    const content = quote.replace(/^[^:：]{1,36}[:：][ \t]*/u, "")
    const category = classify(section, quote, content)
    if (!category) return
    const excerpt = Array.from(quote).slice(0, 400).join("").trimEnd()
    const key = category + ":" + canonical(excerpt).replace(/[.!。！]+$/u, "")
    const quotes = category === "duties" && section === "duties" ? explicitDuties : result[category]
    if (quotes.length >= 20 || seen.has(key)) return
    seen.add(key)
    quotes.push(excerpt)
  }

  const plain = hasDescriptionMarkup(text) ? descriptionBlocks(text) : text
  for (const raw of plain.replace(/<!--[\s\S]*?-->/gu, "").split(/[\r\n•▪■●]+/u)) {
    const line = raw.replace(leader, "")
    for (const part of segments(line, section)) {
      section = part.section
      let start = 0
      for (const separator of part.content.matchAll(separators)) {
        readQuote(part.content.slice(start, separator.index + 1))
        start = separator.index + separator[0].length
      }
      readQuote(part.content.slice(start))
    }
  }
  result.duties = explicitDuties.concat(result.duties).slice(0, 20)
  return result
}

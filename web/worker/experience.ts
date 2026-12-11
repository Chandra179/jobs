import type { Experience, Requirement } from "./types.ts"

const durationNumber = String.raw`(?:[0-9]{1,3}(?:\.[0-9]{1,2})?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`
const discipline = String.raw`(?:full[- ]stack|front[- ]end|back[- ]end|mobile|platform)`
const broad = String.raw`(?:(?:software|${discipline}(?: software)?)[- ](?:engineering|development)|programming|web development|data engineering|data science|product management|project management|customer support|the industry)`
const duration = new RegExp(String.raw`\b(${durationNumber})(?:\s*(?:[-–—]|\bto\b)\s*(${durationNumber}))?\s*\+?\s*(years?|yrs?|months?|mos?)\b(?:\s*\+)?`, "g")
const alternative = new RegExp(String.raw`\bor\s+(?:equivalent\b|(?:a\s+)?(?:bachelor['’]s|master['’]s|college|university)\s+degree\b|(?:at least\s+)?${durationNumber}\s*\+?\s*(?:years?|yrs?|months?|mos?)\b)`)
const general = new RegExp(String.raw`^(?:(?:professional|relevant|related|prior|previous|industry|commercial|work|working|full[- ]time|hands[- ]on|demonstrated)(?:\s+|$))*(?:${broad}|software)?$`)
const broadScope = new RegExp(String.raw`^(?:${broad}|software (?:engineer|developer)|data (?:engineer|scientist)|product manager|project manager|related field|relevant roles?|similar (?:[\p{L}-]+\s+){0,4}roles?)\b`, "u")
const implicitOverall = new RegExp(String.raw`^\s+(?:in|of|working in|as (?:a|an))\s+(?:${broad}|software (?:engineer|developer))\b`)
const scoped = /^\s+(?:(?:in|with|using|as|of)(?:,\s*|\s+)(?:(?:a|an)\s+)?|(?:working\s+(?:with|in|on)|building|developing|managing|designing|implementing|leading|writing|operating)(?:,\s*|\s+))/
const experienceTerms = /\b(?:experience|years?|yrs?|months?|mos?)\b/i
const words = "zero one two three four five six seven eight nine ten eleven twelve".split(" ")

const sections = new Map<string, Requirement["level"] | "">([
  ...["preferred", "preferred qualifications", "preferred requirements", "preferred skills", "desired qualifications", "nice to have", "nice-to-have", "bonus", "bonus points"].map((label) => [label, "preferred"] as const),
  ...["required", "requirements", "minimum requirements", "minimum qualifications", "required qualifications", "basic qualifications", "qualifications", "what you need", "what you'll bring", "what you’ll bring", "what we look for", "what we're looking for", "what we’re looking for", "what we require"].map((label) => [label, "required"] as const),
  ...["benefits", "what we offer", "compensation", "salary"].map((label) => [label, "unspecified"] as const),
  ...["responsibilities", "about us", "about the role", "who we are", "what you'll do", "what you’ll do", "how to apply"].map((label) => [label, ""] as const),
])

function scopeOf(title: string, before: string, after: string): Requirement["scope"] | undefined {
  const match = /^['’]?\s+(?:or more\s+)?(?:of\s+)?((?:[\p{L}][\p{L}/-]*\s+){0,6}?)experience\b/u.exec(after)
  if (match) {
    const qualifier = match[1].trim()
    if (/ (?:and|or) /.test(" " + qualifier + " ")) return
    if (!general.test(qualifier)) return "specialized"
    const remaining = after.slice(match[0].length)
    const prefix = scoped.exec(remaining)
    if (prefix) {
      const context = remaining.slice(prefix[0].length)
      if (!broadScope.test(context) && context !== title && !context.startsWith(title + " ")) return "specialized"
    }
    return "overall"
  }
  if (/\bexperience\s*(?:(?:required|of)\s*)?[:=]?\s*$/.test(before)) {
    return general.test(before.split("experience")[0].trim()) ? "overall" : "specialized"
  }
  if (implicitOverall.test(after)) return "overall"
}

function months(value: string, unit: string) {
  const number = /^\d/.test(value) ? Number(value) : words.indexOf(value)
  const count = number * (unit.startsWith("y") ? 12 : 1)
  return count >= 0 && count <= 1200 ? Math.round(count) : undefined
}

export function extractExperience(title: string, text: string, structured?: number): Experience | undefined {
  const result: Experience = { minimum_required_months: structured, requirements: [] }
  if (structured !== undefined) result.requirements.push({
    min_months: structured, scope: "overall", level: "required", source: "structured", evidence: "experienceRequirements",
  })
  if (!experienceTerms.test(text)) return result.requirements.length ? result : undefined
  let section: Requirement["level"] | "" = ""
  for (const part of text.split(/[.;!?][\t ]+|[\r\n•]+/)) {
    let evidence = part.trim().replace(/\s+/gu, " ")
    const colon = evidence.indexOf(":")
    const label = (colon < 0 ? evidence : evidence.slice(0, colon)).replace(/^[#* \t–—-]+|[#* \t–—-]+$/gu, "").toLowerCase()
    const nextSection = sections.get(label)
    if (nextSection !== undefined) {
      section = nextSection
      evidence = colon < 0 ? "" : evidence.slice(colon + 1).trim()
    }
    if (!experienceTerms.test(evidence)) continue
    const clause = evidence.toLowerCase()
    if (/\b(?:we (?:have|bring)|our (?:team|staff|company|founders) (?:has|have|brings?))\b/.test(clause)) continue
    const add = (min_months: number, scope: Requirement["scope"], level: Requirement["level"], max_months?: number) => {
      result.requirements.push({ min_months, max_months, scope, level, evidence, source: "description" })
      if (structured === undefined && scope === "overall" && level === "required") {
        result.minimum_required_months = Math.max(result.minimum_required_months ?? 0, min_months)
      }
    }
    const none = /\bno (?:(?:prior|previous|professional|work)\s+)*experience (?:is )?(?:required|needed|necessary)\b/.exec(clause)
    if (none && section !== "unspecified" && !scoped.test(clause.slice(none.index + none[0].length))) add(0, "overall", "required")
    const matches = [...clause.matchAll(duration)]
    for (const [i, match] of matches.entries()) {
      const previous = matches[i - 1]
      const before = clause.slice(previous ? previous.index + previous[0].length : 0, match.index)
      const after = clause.slice(match.index + match[0].length, matches[i + 1]?.index)
      const scope = scopeOf(title.toLowerCase(), before, after)
      if (!scope || /\b(?:up to|at most|maximum(?: of)?|(?:no|not) more than|no greater than|less than)\s*$/.test(before)) continue
      const min = months(match[1], match[3])
      const max = match[2] === undefined ? undefined : months(match[2], match[3])
      if (min === undefined || (match[2] !== undefined && (max === undefined || max < min))) continue
      const preferred = section === "preferred" ||
        /\b(?:preferred|ideally|desirable|bonus(?: points)?|nice[- ]to[- ]have)(?:\s+with)?\s*[:,(]?\s*$/.test(before) ||
        /(?:^|[\s,(])(?:preferred|desirable|a plus|nice[- ]to[- ]have|optional)\b(?:\s*[,(-–—]?\s*(?:but\s+)?not\s+(?:required|mandatory|necessary))?[\s).,!]*$/.test(after)
      const level = preferred ? "preferred" : section === "unspecified" || alternative.test(clause) ||
        /\b(?:compensation range|salary range|base salary)\b/.test(clause) ? "unspecified" : "required"
      add(min, scope, level, max)
    }
  }
  return result.requirements.length > 0 ? result : undefined
}

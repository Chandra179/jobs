import { descriptionBlocks } from "./description.ts"
import type { Posting } from "./types.ts"

const skills: [string, RegExp][] = [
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

const heading = /\b((?:(?:key|core|your|main|essential) )?responsibilities|what you(?:['’]ll| will) do|(?:deine|ihre) aufgaben|das erwartet dich)|\b(?:(?:(?:minimum|basic|required|preferred|desired) )?(?:qualifications|requirements)|what (?:we require|we value|we(?:['’]re| are) looking for|we look for|you bring)|who you are|technologies|benefits|compensation|salary|what we offer|how to apply|interview process|about (?:you|us|the company)|(?:dein|ihr) profil)\b/gi
const separator = /[\r\n•]+|[.!?;][ \t]+/
const roleAction = /^(?:in this role,?\s+)?(?:you(?:['’]ll| will)|du|sie werden)\s+(?:help\s+)?(?:design|build|develop|implement|maintain|operate|deploy|test|debug|lead|mentor|collaborate|partner|work|improve|entwirfst|entwickelst|betreibst|gestaltest|arbeitest)\b/i
const qualification = /^(?:(?:you (?:must|have|need|should)|(?:strong |solid |proven |prior )?experience|knowledge|familiarity|proficiency|bachelor|minimum)\b|\d+\+?\s+years?\b)/i
const themes: [string, RegExp][] = [
  ["build-and-operate-services", /\b(?:design\w*|build\w*|develop\w*|maintain\w*|operat(?:e|es|ed|ing)|implement\w*|(?:weiter)?entwickl\w*|konzeption|bereitstell\w*)\b.{0,120}\b(?:apis?|services?|micro[- ]?services?|applications?|backend systems?|anwendungen|softwarelösungen)\b/i],
  ["improve-reliability", /\b(?:identif\w*|improv\w*|maintain\w*|ensur\w*|design\w*|resolv\w*|test\w*|debug\w*|sicherstell\w*|optim\w*|automat\w*|fehleranalyse)\b.{0,130}\b(?:reliability|quality|test\w*|incidents?|operational excellence|resilien\w*|fault tolerance|systemstabilität|stabilität|qualität\w*)\b/i],
  ["collaborate-across-teams", /\b(?:collaborat\w*|work\w*|partner\w*|zusammenarbeit|arbeite\w*)\b.{0,85}\b(?:designers?|product (?:managers?|teams?|management|partners?)|stakeholders?|cross[- ]functional|interdisciplinary|interdisziplinär\w*|fachabteilungen|produktmanagement)\b/i],
  ["mentor-and-lead-engineers", /\b(?:mentor\w*|coach\w*|guide\w*|anleit\w*)\b.{0,60}\b(?:engineers?|teammates?|team members?|colleagues?|entwickler\w*|kolleg\w*)\b/i],
]

function* candidates(text: string) {
  const headings = [...text.matchAll(heading)].filter((match) => {
    const before = text.slice(text.lastIndexOf("\n", match.index - 1) + 1, match.index)
    const after = text.slice(match.index + match[0].length).replace(/^[ \t]+/, "")
    return /^[ \t\r#*-]*$/.test(before) || after.startsWith(":") ||
      (/^\p{Lu}/u.test(match[0]) && /^[\p{Lu}\p{Nd}]/u.test(after))
  })
  const clean = (text: string) => text.trim().replace(/\s+/gu, " ").replace(/^[: \-–—•#*]+|[: \-–—•#*]+$/gu, "")
  let found = false
  for (const [index, match] of headings.entries()) {
    if (!match[1]) continue
    found = true
    for (const part of text.slice(match.index + match[0].length, headings[index + 1]?.index).split(separator)) {
      const clause = clean(part)
      if (clause && !qualification.test(clause)) yield clause
    }
  }
  if (!found) {
    for (const part of text.split(separator)) {
      const clause = clean(part)
      if (roleAction.test(clause)) yield clause
    }
  }
}

export function observe(posting: Posting, blocks: string) {
  if (!/\b(?:software engineers?|swe)\b/i.test(posting.title.split(" @ ")[0])) return null
  const text = blocks.includes("<") || blocks.includes("&lt;") ? descriptionBlocks(blocks) : blocks
  const responsibilities: Record<string, string> = {}
  let has_responsibility_candidates = false
  for (const clause of candidates(text)) {
    has_responsibility_candidates = true
    for (const [key, pattern] of themes) {
      if (responsibilities[key]) continue
      const match = pattern.exec(clause)
      if (match) responsibilities[key] = Array.from(clause).length <= 280
        ? clause : Array.from(clause.slice(match.index)).slice(0, 280).join("").trim()
    }
  }
  return {
    source_url: posting.url,
    has_description: text.trim() !== "",
    has_responsibility_candidates,
    skills: skills.filter(([, pattern]) => pattern.test(text)).map(([key]) => key),
    responsibilities,
  }
}

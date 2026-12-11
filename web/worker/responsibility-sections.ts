const labels = {
  duties: [
    "responsibilities", "key responsibilities", "core responsibilities", "your responsibilities",
    "main responsibilities", "essential responsibilities", "roles and responsibilities",
    "what you'll do", "what you will do", "what will you do", "deine aufgaben", "ihre aufgaben", "das erwartet dich",
  ],
  overview: [
    "about the job", "about the role", "about this position", "about the position",
    "about this role", "job description", "role overview", "position overview", "what success looks like",
  ],
  requirements: [
    "requirements", "minimum requirements", "basic requirements", "required requirements",
    "job requirements", "qualifications", "minimum qualifications", "basic qualifications", "required qualifications",
    "what you need to have", "what you need", "what you bring", "what you'll bring",
    "what we require", "what we're looking for", "what we are looking for", "what we look for",
    "who we're looking for", "who are we looking for", "who you are", "about you", "dein profil", "ihr profil",
  ],
  preferred: [
    "nice to have", "nice-to-have", "preferred qualifications", "preferred requirements",
    "preferred skills", "desired qualifications", "desired requirements", "bonus points", "what we value",
  ],
  skills: ["technical skills", "soft skill", "soft skills", "key skills", "hard skills", "technologies"],
  benefits: ["benefits", "compensation", "salary", "what we offer"],
  company: ["about us", "about the company", "about the team", "who we are"],
  application: ["how to apply", "interview process"],
} as const

type Category = keyof typeof labels
type Section = { category: Category | "unlabelled"; text: string }

const categoryByHeading = new Map<string, Category>(
  Object.entries(labels).flatMap(([category, names]) => names.map((name) => [name, category as Category] as const)),
)
const heading = new RegExp(
  "\\b(?:" + [...categoryByHeading.keys()]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replaceAll(" ", "[ \\t]+").replaceAll("'", "['’]"))
    .join("|") + ")\\b",
  "gi",
)

function* sections(text: string): Generator<Section> {
  let offset = 0
  let category: Section["category"] = "unlabelled"
  for (const match of text.matchAll(heading)) {
    const end = match.index + match[0].length
    const before = text.slice(text.lastIndexOf("\n", match.index - 1) + 1, match.index)
    const after = text.slice(end)
    const suffix = /^[ \t*#_]*(?:[:?][ \t]*)?/.exec(after)?.[0] ?? ""
    const next = after.slice(suffix.length)
    const startsLine = /^[ \t\r#*_•–—-]*$/.test(before)
    const startsClause = startsLine || /[.!?;:][ \t]*$/.test(before)
    const titleCase = /^\p{Lu}/u.test(match[0]) && /^\p{Lu}/u.test(match[0].split(/[ \t]+/).at(-1) ?? "")
    const labelled = suffix.includes(":") || suffix.includes("?")
    // Plain-text feeds may flatten a heading and the following sentence.
    const flattened = /^[\p{Lu}\p{Nd}]/u.test(next) && /^\p{Lu}/u.test(match[0]) &&
      (startsClause || titleCase)
    if (!((startsClause && /^[\r\n]|^$/.test(next)) || (labelled && (startsClause || titleCase)) || flattened)) continue

    yield { category, text: text.slice(offset, match.index) }
    const key = match[0].toLowerCase().replaceAll("’", "'").replace(/[ \t]+/g, " ")
    category = categoryByHeading.get(key) ?? "unlabelled"
    offset = end + suffix.length
  }
  yield { category, text: text.slice(offset) }
}

const separator = /[\r\n•]+|[.!?;][ \t]+/
const actions = "design|build|develop|implement|maintain|operate|deploy|test|debug|lead|mentor|coach|guide|collaborate|partner|work|improve|ensure|identify|resolve|entwirfst|entwickelst|betreibst|gestaltest|arbeitest"
const roleAction = new RegExp(
  "^(?:in this role,?\\s+)?(?:you(?:['’]ll| will)|du|sie werden)\\s+(?:help\\s+)?" + "(?:" + actions + ")\\b",
  "i",
)
const imperative = new RegExp("^(?:help\\s+)?(?:" + actions + ")\\b", "i")
const qualification = /^(?:(?:you (?:(?:will )?(?:must|have|need|should))|(?:strong |solid |proven |prior )?experience|knowledge|familiarity|proficiency|bachelor|minimum|must|at least|required|preferred)\b|\d+\+?\s+years?\b)/i

export function* responsibilityCandidates(text: string): Generator<string> {
  const classified = [...sections(text)]
  // Prefer examples from a dedicated duties section, even if an overview
  // appears earlier. Require a clearer action cue in a mixed section.
  for (const category of ["duties", "overview", "unlabelled"] as const) {
    for (const section of classified) {
      if (section.category !== category) continue
      for (const part of section.text.split(separator)) {
        const clause = part.trim().replace(/\s+/gu, " ").replace(/^[: \-–—•#*]+|[: \-–—•#*]+$/gu, "")
        if (!clause || qualification.test(clause)) continue
        if (category === "duties" || roleAction.test(clause) || (category === "overview" && imperative.test(clause))) {
          yield clause
        }
      }
    }
  }
}

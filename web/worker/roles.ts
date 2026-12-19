import definitions from "../../server/internal/processor/roles.json" with { type: "json" }
import extraSkills from "../../server/internal/processor/role-skills.json" with { type: "json" }
import { analysisVersion, extractJobAnalysis } from "../shared/job-analysis-extractor.ts"
import type { JobAnalysis } from "../shared/job-analysis.ts"
import { skills } from "./signals.ts"

const roles = definitions.map(([name, pattern]) => ({ name, pattern: new RegExp("\\b(?:" + pattern + ")\\b") }))
const { Recruitment, ...otherSkills } = extraSkills
const recruitment = new RegExp("\\b(?:" + Recruitment + ")\\b", "i")
const tracked = [...skills, ...Object.entries(otherSkills).map(([name, pattern]): [string, RegExp] =>
  [name, new RegExp("\\b(?:" + pattern + ")\\b", name === "Excel" ? "" : "i")])]

// Match specializations before broad aliases, with one bucket per posting.
export function roleSignals(title: string, description: string, analysis?: JobAnalysis, evidence = description) {
  const normalized = title.split(" @ ")[0].toLowerCase().replace(/[^a-z0-9]+/g, " ")
  const role = roles.find(({ pattern }) => pattern.test(normalized))
  if (!role) return
  const roleSkills = tracked.filter(([, pattern]) => pattern.test(description)).map(([key]) => key)
  const sections = analysis?.version === analysisVersion ? analysis : extractJobAnalysis(evidence)
  if ([...sections.duties, ...sections.required_qualifications, ...sections.preferred_qualifications]
    .some((quote) => recruitment.test(quote))) {
    roleSkills.push("Recruitment")
  }
  return { name: role.name, analyzed: Boolean(description.trim()), skills: roleSkills, recruitment_checked: true, analysis_version: analysisVersion }
}

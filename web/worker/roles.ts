import definitions from "../../server/internal/processor/roles.json" with { type: "json" }
import extraSkills from "../../server/internal/processor/role-skills.json" with { type: "json" }
import { skills } from "./signals.ts"

const roles = definitions.map(([name, pattern]) => ({ name, pattern: new RegExp("\\b(?:" + pattern + ")\\b") }))
const tracked = [...skills, ...Object.entries(extraSkills).map(([name, pattern]): [string, RegExp] =>
  [name, new RegExp("\\b(?:" + pattern + ")\\b", name === "Excel" ? "" : "i")])]

// Match specializations before broad aliases, with one bucket per posting.
export function roleSignals(title: string, description: string) {
  const normalized = title.split(" @ ")[0].toLowerCase().replace(/[^a-z0-9]+/g, " ")
  const role = roles.find(({ pattern }) => pattern.test(normalized))
  if (!role) return
  return {
    name: role.name, analyzed: Boolean(description.trim()),
    skills: tracked.filter(([, pattern]) => pattern.test(description)).map(([key]) => key),
  }
}

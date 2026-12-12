import type { Workplace } from "@/api/jobs"
import { trendDates } from "@/lib/job-display"
import { platformName } from "../../shared/job-platforms"

export const workplaceLabels: Record<Workplace, string> = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" }
export const locations = [
  ["indonesia", "Indonesia"],
  ["asia", "Asia"],
  ["europe", "Europe"],
  ["north-america", "North America"],
  ["south-america", "South America"],
  ["africa", "Africa"],
  ["oceania", "Oceania"],
  ["worldwide", "Worldwide"],
] as const
export const experienceOptions = [
  ["internship", "Internship"], ["none", "0 years"], ["over-2", ">2 years"],
  ["over-4", ">4 years"], ["over-6", ">6 years"],
] as const
export const searchFilterNames = ["q", "workplace_type", "job_experience", "location"] as const
export const filterNames = [...searchFilterNames, "candidate_experience_months"] as const
export const insightPeriods = [7, 14, 30] as const
export type InsightPeriod = typeof insightPeriods[number]

export type RecentSearch = { id: string; query: string; title: string; filters: string; searchedAt?: number }

export function searchFilters(params: URLSearchParams) {
  const search = new URLSearchParams()
  for (const key of filterNames) {
    const value = params.get(key)?.trim()
    if (value) search.set(key, value)
  }
  const sources = new Set(params.getAll("source").map((value) => value.trim()).filter(Boolean))
  for (const source of Array.from(sources).sort()) search.append("source", source)
  return search
}

export function platformSelectionLabel(sources: string[]) {
  if (sources.length === 1) return platformName(sources[0])
  return sources.length ? `${sources.length} platforms` : "All platforms"
}

export function describeSearch(params: URLSearchParams): RecentSearch | undefined {
  const search = searchFilters(params)
  const query = search.toString()
  if (!query) return undefined
  const title = search.get("q")?.replace(/\s+/gu, " ") || "All titles"
  const workplace = search.get("workplace_type") as Workplace | null
  const location = locations.find(([value]) => value === search.get("location"))?.[1]
  const experience = experienceOptions.find(([value]) => value === search.get("job_experience"))?.[1]
  const candidate = search.get("candidate_experience_months")
  const sources = search.getAll("source")
  const filters = [location, workplace && workplaceLabels[workplace], experience, candidate && `I have ${candidate} months`,
    sources.length && platformSelectionLabel(sources)].filter(Boolean).join(" · ")
  const id = new URLSearchParams(search)
  if (id.has("q")) id.set("q", title.toLowerCase())
  return { id: id.toString(), query, title, filters }
}

export function insightsParams(key: "all" | "search", end: string, query = "") {
  const params = new URLSearchParams(query)
  params.set("search_key", key)
  params.set("page_size", "30")
  params.set("posted_from", trendDates(end, 30)[0])
  params.set("posted_to", end)
  return params
}

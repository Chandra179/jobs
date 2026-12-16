import type { Workplace } from "@/api/jobs"
import { trendDates } from "@/lib/job-display"
import { platformName } from "../../shared/job-platforms"
import { jobRecencyOptions } from "../../shared/job-recency"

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
const multiFilters = ["workplace_type", "job_experience", "location", "source"] as const
export const insightPeriods = [7, 14, 30] as const
export type InsightPeriod = typeof insightPeriods[number]

export type RecentSearch = { id: string; query: string; title: string; filters: string; searchedAt?: number }

export function searchFilters(params: URLSearchParams) {
  const search = new URLSearchParams()
  const query = params.get("q")?.trim()
  if (query) search.set("q", query)
  for (const key of multiFilters) {
    const values = new Set(params.getAll(key).map(value => value.trim()).filter(Boolean))
    for (const value of [...values].sort()) search.append(key, value)
  }
  const candidate = params.get("candidate_experience_months")?.trim()
  if (candidate) search.set("candidate_experience_months", candidate)
  const recency = jobRecencyOptions.find(([id]) => id === params.get("recency"))
  if (recency) search.set("recency", recency[0])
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
  function labels(key: string, options: readonly (readonly [string, string])[]) {
    const selected = search.getAll(key)
    return options.filter(([id]) => selected.includes(id)).map(([, label]) => label).join(", ")
  }
  const candidate = search.get("candidate_experience_months")
  const sources = search.getAll("source")
  const filters = [labels("location", locations), labels("workplace_type", Object.entries(workplaceLabels)),
    labels("job_experience", experienceOptions), candidate && `I have ${candidate} months`, labels("recency", jobRecencyOptions),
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

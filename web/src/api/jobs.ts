import type { JobAnalysis } from "../../shared/job-analysis.ts"

export type Workplace = "remote" | "hybrid" | "onsite"
export type JobPlatform = { id: string; name: string }

export type Job = {
  id: string
  source: string
  board?: string
  title: string
  company?: string
  location?: string
  workplace_type?: Workplace
  employment_type?: string
  description?: string
  description_formatted?: string
  description_headings?: { text: string; level: number }[]
  analysis?: JobAnalysis
  published_at?: string
  updated_at?: string
  url: string
  apply_url?: string
  tags?: string[]
  eligible_countries?: string[]
  salary?: { min?: number; max?: number; currency?: string; period?: string; text?: string }
  experience?: { minimum_required_months?: number }
}

export type SearchResult = {
  jobs: Job[]
  sources: { status: string }[] | null
  pagination: { page: number; page_size: number; total: number; total_pages: number; has_next: boolean }
}

export type InsightExample = { posting_id: string; excerpt: string; source_url: string }
export type InsightThemes = Record<string, { posts: number; examples: InsightExample[] }>

export type RoleSummary = { posts: number; analyzed: number; skill_counts: Record<string, number> }

export type InsightsResult = {
  sources?: SearchResult["sources"]
  days: {
    post_date: string
    payload: {
      classified_posts?: number
      function_counts?: Record<string, number>
      industry_counts?: Record<string, number>
      roles?: Record<string, RoleSummary>
      total_posts: number
      posts_with_description?: number
      posts_matching_tracked_themes: number
      skill_counts: Record<string, number>
      responsibilities: InsightThemes
      posts_with_responsibility_candidates?: number
      experience?: InsightThemes
      required_education?: InsightThemes
      preferred_education?: InsightThemes
      required_qualifications?: InsightThemes
      preferred_qualifications?: InsightThemes
    }
  }[]
}

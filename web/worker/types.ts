import type { Feed } from "./feeds.ts"
import type { JobAnalysis } from "../shared/job-analysis.ts"

export type SQLValue = string | number | null
export interface Statement {
  bind(...values: SQLValue[]): Statement
  first<T>(): Promise<T | null>
  iterate?<T>(): Iterable<T>
  all<T>(): Promise<{ results: T[] }>
  run(): Promise<unknown>
}
export interface Database {
  prepare(sql: string): Statement
  batch<T = unknown>(statements: Statement[]): Promise<{ results: T[] }[]>
}
export interface Env {
  JOOBLE_API_KEY?: string
  OPENWEBNINJA_API_KEY?: string
  DB: Database
  ASSETS: { fetch(request: Request): Promise<Response> }
}

export type Requirement = {
  min_months: number
  max_months?: number
  scope: "overall" | "specialized"
  level: "required" | "preferred" | "unspecified"
  evidence: string
  source: "structured" | "description"
}
export type Experience = { minimum_required_months?: number; requirements: Requirement[] }

export type Posting = {
  id: string
  source: Feed["source"]
  source_id: string
  board?: string
  title: string
  company_industry?: string
  company_description?: string
  company?: string
  location?: string
  workplace_type?: string
  employment_type?: string
  description?: string
  description_formatted?: string
  description_headings?: { text: string; level: number }[]
  analysis?: JobAnalysis
  url: string
  apply_url?: string
  published_at?: string
  updated_at?: string
  expires_at?: string
  tags?: string[]
  eligible_countries?: string[]
  salary?: { min?: number; max?: number; currency?: string; period?: string; text?: string }
  experience?: Experience
}

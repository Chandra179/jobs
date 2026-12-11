export type Feed = { source: "greenhouse" | "himalayas"; board?: string; url: string; cron: string }
export const feeds: readonly Feed[] = [
  { source: "greenhouse", board: "stripe", url: "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true", cron: "0 * * * *" },
  { source: "himalayas", url: "https://himalayas.app/jobs/api/search", cron: "15 * * * *" },
]

export type SQLValue = string | number | null
export interface Statement {
  bind(...values: SQLValue[]): Statement
  first<T>(): Promise<T | null>
  all<T>(): Promise<{ results: T[] }>
  run(): Promise<unknown>
}
export interface Database {
  prepare(sql: string): Statement
  batch<T = unknown>(statements: Statement[]): Promise<{ results: T[] }[]>
}
export interface Env {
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
  company?: string
  location?: string
  workplace_type?: string
  employment_type?: string
  description?: string
  url: string
  apply_url?: string
  published_at?: string
  expires_at?: string
  tags?: string[]
  eligible_countries?: string[]
  salary?: { min?: number; max?: number; currency?: string; period?: string }
  experience?: Experience
}

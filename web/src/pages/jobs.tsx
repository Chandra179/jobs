import { useRef, useState, type FormEvent, type ReactNode } from "react"
import {
  ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, BriefcaseBusiness, ChevronDown, MapPin, Search,
} from "lucide-react"
import { Link, useOutletContext, useSearchParams } from "react-router-dom"

import type { Job, JobPlatform, SearchResult } from "@/api/jobs"
import { useApiQuery } from "@/api/use-api-query"
import type { Workspace } from "@/components/app-shell"
import { PlatformPicker } from "@/components/platform-picker"
import { RequestStatus } from "@/components/request-status"
import { jobDescriptionBlocks, type DescriptionList } from "@/lib/job-description"
import { dateLabel, sourceLink } from "@/lib/job-display"
import { describeSearch, experienceOptions, locations, platformSelectionLabel, searchFilterNames, searchFilters, workplaceLabels } from "@/lib/job-search"
import { platformName } from "../../shared/job-platforms"

const pageSize = 10

function experienceLabel(months?: number) {
  if (months === undefined) return null
  if (months === 0) return "No experience required"
  if (months % 12 === 0) return months / 12 + (months === 12 ? "+ year" : "+ years")
  return months + (months === 1 ? "+ month" : "+ months")
}

function CompanyMark({ job }: { job: Job }) {
  const name = job.company || job.source
  const colors = ["moss", "purple", "amber", "blue"]
  const color = colors[(name.codePointAt(0) ?? 0) % colors.length]
  return <span className={"company-mark " + color} aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span>
}

function JobDescriptionList({ list }: { list: DescriptionList }) {
  const List = list.kind
  return (
    <List start={list.items[0].number}>
      {list.items.map(({ text, number, lists }, index) => (
        <li key={index} value={number}>
          {text}
          {lists.map((child, childIndex) => <JobDescriptionList key={childIndex} list={child} />)}
        </li>
      ))}
    </List>
  )
}

function JobDetail({ job, saved, toggleSaved }: { job: Job; saved: boolean; toggleSaved: () => void }) {
  const source = sourceLink(job.url)
  const apply = sourceLink(job.apply_url)
  const experience = experienceLabel(job.experience?.minimum_required_months)
  const workplace = job.workplace_type && workplaceLabels[job.workplace_type]
  const pay = job.salary
  const salary = pay && (pay.text || [pay.currency, [pay.min, pay.max].filter((value) => value !== undefined).join(" – "), pay.period].filter(Boolean).join(" "))
  const description = jobDescriptionBlocks(job.description_formatted ?? job.description ?? "", job.description_headings, job.description_formatted !== undefined)

  return (
    <>
      <div className="job-detail-top">
        <CompanyMark job={job} />
        <button type="button" className="quiet-icon" onClick={toggleSaved} aria-label={saved ? "Remove saved job" : "Save job"} aria-pressed={saved}>
          <Bookmark size={19} fill={saved ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="job-detail-title">
        {job.company && <p>{job.company}</p>}
        <h2>{job.title}</h2>
      </div>
      <div className="job-detail-meta">
        {job.location && <span><MapPin size={15} aria-hidden="true" />{job.location}</span>}
        {[workplace, job.employment_type, experience, salary].filter(Boolean).map((item, index) => <span key={index}>{item}</span>)}
      </div>
      {job.eligible_countries && job.eligible_countries.length > 0 && (
        <p className="job-source">Eligible countries: {job.eligible_countries.join(", ")}</p>
      )}
      <div className="job-actions">
        {source && <a className="primary-action" href={source} target="_blank" rel="noreferrer">View original posting <ArrowUpRight size={16} /></a>}
        {apply && apply !== source && <a className="secondary-action" href={apply} target="_blank" rel="noreferrer">Apply <ArrowUpRight size={16} /></a>}
        <span className="job-platform">via {platformName(job.source)}{job.board && " · " + job.board}</span>
      </div>
      <section className="detail-section">
        <h3>Job description</h3>
        <div className="job-description">
          {description.length ? description.map((block, index) => {
            if ("items" in block) return <JobDescriptionList key={index} list={block} />
            const Block = block.kind
            return <Block key={index}>{block.text}</Block>
          })
            : <p>This source did not include a description.</p>}
        </div>
      </section>
      {job.tags && job.tags.length > 0 && (
        <section className="detail-section">
          <h3>Tags from the source</h3>
          <ul className="job-tags">{[...new Set(job.tags)].map((tag) => <li key={tag}>{tag}</li>)}</ul>
        </section>
      )}
      {job.published_at && <p className="job-source">Posted {dateLabel(job.published_at)}</p>}
    </>
  )
}

function SearchForm({ filters, submit, catalog }: {
  filters: URLSearchParams
  submit: (filters: URLSearchParams) => void
  catalog: ReturnType<typeof useApiQuery<{ platforms: JobPlatform[] }>>
}) {
  const candidate = filters.get("candidate_experience_months")
  const [selected, setSelected] = useState(() => filters.getAll("source"))
  const [platformsOpen, setPlatformsOpen] = useState(false)
  const platforms = catalog.data?.platforms.slice().sort((a, b) => a.name.localeCompare(b.name))

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const next = new URLSearchParams()
    for (const name of searchFilterNames) {
      const value = String(form.get(name) ?? "").trim()
      if (value) next.set(name, value)
    }
    if (next.get("job_experience") === "candidate") {
      next.delete("job_experience")
      if (candidate !== null) next.set("candidate_experience_months", candidate)
    }
    for (const source of selected) next.append("source", source)
    setPlatformsOpen(false)
    submit(searchFilters(next))
  }

  return (
    <form className="job-filters" role="search" onSubmit={handleSubmit}>
      <div className="job-search">
        <Search size={18} aria-hidden="true" />
        <input type="search" name="q" aria-label="Search jobs" placeholder="Search title, company, or skill" defaultValue={filters.get("q") ?? ""} maxLength={200} />
      </div>
      <label className="select-control">
        <select name="workplace_type" aria-label="Workplace" defaultValue={filters.get("workplace_type") ?? ""}>
          <option value="">Any workplace</option>
          {Object.entries(workplaceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <ChevronDown size={15} aria-hidden="true" />
      </label>
      <label className="select-control">
        <select name="job_experience" aria-label="Job experience" defaultValue={filters.get("job_experience") ?? (candidate !== null ? "candidate" : "")}>
          <option value="">Any experience</option>
          {experienceOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          {candidate !== null && <option value="candidate">I have {candidate} months</option>}
        </select>
        <ChevronDown size={15} aria-hidden="true" />
      </label>
      <label className="select-control">
        <select name="location" aria-label="Location" defaultValue={filters.get("location") ?? ""}>
          <option value="">Any location</option>
          {locations.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <ChevronDown size={15} aria-hidden="true" />
      </label>
      <PlatformPicker platforms={platforms} selected={selected} onChange={setSelected} open={platformsOpen}
        onOpenChange={setPlatformsOpen} error={catalog.error} retry={catalog.retry} />
      <button type="submit" className="primary-action search-submit">Search</button>
    </form>
  )
}

export function JobsPage({ savedOnly = false }: { savedOnly?: boolean }) {
  const { saved, searchInsights } = useOutletContext<Workspace>()
  const [params, setParams] = useSearchParams()
  const filters = searchFilters(params)
  const sources = filters.getAll("source")
  const currentSearch = describeSearch(filters)
  const savedSearch = currentSearch && searchInsights.recent.find((search) => search.id === currentSearch.id)
  const requestedPage = Number(params.get("page"))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const request = new URLSearchParams(filters)
  request.set("page", String(page))
  request.set("page_size", String(pageSize))
  const { data, error, loading, retry } = useApiQuery<SearchResult>(
    savedOnly ? null : "/jobs/search?" + request,
  )
  const catalog = useApiQuery<{ platforms: JobPlatform[] }>(savedOnly ? null : "/jobs/sources")
  const results = savedOnly ? saved : data?.jobs
  const pagination = data?.pagination
  const unavailable = data?.sources?.some((source) => source.status === "unavailable")
  const total = pagination?.total ?? saved.length

  function changePage(next: number) {
    const query = new URLSearchParams(filters)
    if (next > 1) query.set("page", String(next))
    setParams(query)
    window.scrollTo({ top: 0 })
  }

  function submitSearch(next: URLSearchParams) {
    setParams(next)
    searchInsights.rememberSearch(next)
  }

  function clearPlatforms() {
    const next = new URLSearchParams(filters)
    next.delete("source")
    submitSearch(next)
  }

  return (
    <div className="browse-page">
      <header className="browse-heading">
        <h1>{savedOnly ? "Saved jobs" : "Browse jobs"}</h1>
        <p>{savedOnly ? "Revisit the roles you’ve kept for later." : "Search job postings across the available sources."}</p>
      </header>

      {!savedOnly && (
        <SearchForm key={filters.toString()} filters={filters} submit={submitSearch} catalog={catalog} />
      )}
      {!savedOnly && savedSearch && (
        <Link className="search-insights-link" to="/" state={{ insightSearchId: savedSearch.id }}>
          View search insights <ArrowRight size={15} aria-hidden="true" />
        </Link>
      )}
      {loading && <RequestStatus title="Searching job sources…" />}
      {error && <RequestStatus title="Could not load jobs" error={error} retry={retry} />}
      {unavailable && <p className="result-count" role="status">Some sources are unavailable. Results may be incomplete.</p>}
      {results && results.length > 0 && (
        <>
          <p className="result-count" aria-live="polite">
            {pagination && total > pagination.page_size && <>{(pagination.page - 1) * pagination.page_size + 1}–{(pagination.page - 1) * pagination.page_size + results.length} of </>}
            {total} {total === 1 ? "job" : "jobs"}
            {sources.length > 0 && <> · {platformSelectionLabel(sources)}</>}
          </p>
          <JobResults key={savedOnly ? "saved" : request.toString()} results={results} footer={
            pagination && pagination.total_pages > 1 && (
              <nav className="job-pagination" aria-label="Search result pages">
                <button className="secondary-action" type="button" disabled={page <= 1} onClick={() => changePage(page - 1)}><ArrowLeft size={15} /> Previous</button>
                <span>Page {pagination.page} of {pagination.total_pages}</span>
                <button className="secondary-action" type="button" disabled={!pagination.has_next} onClick={() => changePage(page + 1)}>Next <ArrowRight size={15} /></button>
              </nav>
            )
          } />
        </>
      )}
      {results && results.length === 0 && (
        <section className="job-empty insights-panel">
          {savedOnly ? <Bookmark size={25} /> : <BriefcaseBusiness size={25} />}
          <h2>{savedOnly ? "No saved jobs yet" : page > 1 ? "This page is empty" : "No matching jobs"}</h2>
          <p>{savedOnly ? "Save a job while browsing to find it here later." : page > 1 ? "Return to the first page to see the latest results." : sources.length ? "Try searching across all platforms." : "Try a different search term or clear your filters."}</p>
          {savedOnly ? (
            <Link className="primary-action" to="/jobs">Browse jobs <ArrowRight size={16} /></Link>
          ) : page > 1 ? (
            <button className="primary-action" type="button" onClick={() => changePage(1)}>First page</button>
          ) : sources.length > 0 ? (
            <button className="primary-action" type="button" onClick={clearPlatforms}>Search all platforms</button>
          ) : filters.size > 0 && (
            <button className="primary-action" type="button" onClick={() => setParams({})}>Clear filters</button>
          )}
        </section>
      )}
    </div>
  )
}

function JobResults({ results, footer }: { results: Job[]; footer?: ReactNode }) {
  const { saved, toggleSaved } = useOutletContext<Workspace>()
  const [selectedID, setSelectedID] = useState("")
  const details = useRef<HTMLElement>(null)
  const selectedResult = useRef<HTMLButtonElement>(null)
  const savedIDs = new Set(saved.map((job) => job.id))
  const selected = results.find((job) => job.id === selectedID) ?? results[0]

  function selectJob(id: string) {
    setSelectedID(id)
    if (window.matchMedia("(max-width: 760px)").matches) {
      requestAnimationFrame(() => {
        details.current?.focus({ preventScroll: true })
        details.current?.scrollIntoView({ block: "start" })
      })
    }
  }

  return (
    <div className="browse-grid">
      <div className="job-results-column">
        <ul className="job-list" aria-label="Job results">
          {results.map((job) => {
            const isSaved = savedIDs.has(job.id)
            const workplace = job.workplace_type && workplaceLabels[job.workplace_type]
            const meta = [workplace, experienceLabel(job.experience?.minimum_required_months)].filter(Boolean).join(" · ")
            return (
              <li key={job.id} className="job-row" data-active={selected.id === job.id}>
                <button className="job-option" type="button" aria-pressed={selected.id === job.id} onClick={() => selectJob(job.id)} ref={selected.id === job.id ? selectedResult : null}>
                  <CompanyMark job={job} />
                  <span className="job-row-copy">
                    <strong>{job.title}</strong>
                    <span>{[job.company || job.source, job.location].filter(Boolean).join(" · ")}</span>
                    {meta && <span className="job-row-meta">{meta}</span>}
                    <span className="job-platform">via {platformName(job.source)}</span>
                  </span>
                </button>
                <button className="quiet-icon row-save" type="button" aria-label={(isSaved ? "Remove saved " : "Save ") + job.title} aria-pressed={isSaved} onClick={() => toggleSaved(job)}>
                  <Bookmark size={17} fill={isSaved ? "currentColor" : "none"} />
                </button>
              </li>
            )
          })}
        </ul>
        {footer}
      </div>
      <article className="job-detail insights-panel" ref={details} tabIndex={-1} aria-label="Selected job details">
        <button className="back-to-results" type="button" onClick={() => {
          selectedResult.current?.focus({ preventScroll: true })
          selectedResult.current?.scrollIntoView({ block: "center" })
        }}><ArrowLeft size={16} aria-hidden="true" />Back to results</button>
        <JobDetail job={selected} saved={savedIDs.has(selected.id)} toggleSaved={() => toggleSaved(selected)} />
      </article>
    </div>
  )
}

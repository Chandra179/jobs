import { useEffect, useRef, useState } from "react"
import { ArrowRight, ArrowUpRight, BriefcaseBusiness, CalendarDays, ChevronDown, Code2 } from "lucide-react"
import { Link } from "react-router-dom"

import type { InsightsResult } from "@/api/jobs"
import { useApiQuery } from "@/api/use-api-query"
import { RequestStatus } from "@/components/request-status"
import { dateLabel, skillLabel, sourceLink, themeLabels, trendDates } from "@/lib/job-display"

const periods = [7, 14, 30] as const
type Period = (typeof periods)[number]
const scopes = [
  { value: "all", label: "All jobs", icon: BriefcaseBusiness },
  { value: "software-engineer", label: "Software Engineer", icon: Code2 },
] as const
type Scope = typeof scopes[number]["value"]

export function HomePage() {
  const [scope, setScope] = useState<Scope>("all")
  const [period, setPeriod] = useState<Period>(7)
  const [rangeEnd, setRangeEnd] = useState<string>()
  const engineeringScope = useRef<HTMLInputElement>(null)
  const { data, error, loading, retry } = useApiQuery<InsightsResult>(
    "/jobs/insights?" + new URLSearchParams({
      search_key: scope,
      page_size: "30",
      ...(rangeEnd && { posted_to: rangeEnd }),
    }),
  )
  const latest = data?.days[0]?.post_date
  const end = rangeEnd ?? latest
  const dates = end ? trendDates(end, period) : []
  const first = dates[0]
  const dateRange = first && end && (
    dateLabel(first, first.slice(0, 4) !== end.slice(0, 4) ? { month: "short", day: "numeric", year: "numeric" } : undefined)
    + " – " + dateLabel(end, { month: "short", day: "numeric", year: "numeric" })
  )
  const showDetails = scope === "software-engineer"
  const hasPostingsInRange = latest && dates.includes(latest)

  function changeScope(next: Scope) {
    setRangeEnd(end)
    setScope(next)
  }

  return (
    <div className="insights-page">
      <section className="insights-masthead" aria-labelledby="insights-title">
        <div className="masthead-copy">
          <h1 id="insights-title">Market insights</h1>
          <p>Track posting activity across our job sources and explore what employers ask for in software engineering.</p>
          <Link className="masthead-link" to="/jobs">Browse jobs <ArrowRight size={16} /></Link>
        </div>
      </section>

      <div className="insights-toolbar">
        <fieldset className="scope-switch">
          <legend className="sr-only">Job scope</legend>
          {scopes.map(({ value, label, icon: Icon }) => (
            <label key={value} className="scope-option">
              <input ref={value === "software-engineer" ? engineeringScope : undefined} className="sr-only" type="radio" name="insights-scope" value={value} checked={scope === value} onChange={() => changeScope(value)} />
              <span><Icon size={15} aria-hidden="true" />{label}</span>
            </label>
          ))}
        </fieldset>
        {dateRange && (
          <p className="insights-date"><CalendarDays size={13} aria-hidden="true" /><span>{dateRange}</span></p>
        )}
        <div className="period-switch" role="group" aria-label="Date range">
          {periods.map((value) => (
            <button key={value} type="button" aria-pressed={period === value} onClick={() => setPeriod(value)}>
              {value} days
            </button>
          ))}
        </div>
      </div>

      {loading && <RequestStatus title="Loading market insights…" />}
      {error && <RequestStatus title="Could not load market insights" error={error} retry={retry} />}
      {data && !hasPostingsInRange && (
        <section className="insights-panel job-empty">
          <h2>No daily insights yet</h2>
          <p>Posting activity will appear once dated listings are available for this view.</p>
        </section>
      )}
      {data && hasPostingsInRange && <InsightsDashboard key={scope + latest} latest={latest} dates={dates} period={period} rows={data.days} showDetails={showDetails} />}
      {!showDetails && (
        <section className="insights-panel scope-note" aria-labelledby="scope-note-title">
          <div className="panel-heading">
            <div>
              <h2 id="scope-note-title">Skills and responsibilities</h2>
              <p>Available for software engineering roles.</p>
            </div>
          </div>
          <button className="secondary-action" type="button" onClick={() => {
            changeScope("software-engineer")
            engineeringScope.current?.focus()
          }}>
            View Software Engineer insights <ArrowRight size={15} aria-hidden="true" />
          </button>
        </section>
      )}
    </div>
  )
}

function InsightsDashboard({ latest, dates, period, rows, showDetails }: {
  latest: string
  dates: string[]
  period: Period
  rows: InsightsResult["days"]
  showDetails: boolean
}) {
  const [focusedDate, setFocusedDate] = useState(latest)
  const selectedDate = dates.includes(focusedDate) ? focusedDate : latest
  const chartViewport = useRef<HTMLDivElement>(null)
  const activeBar = useRef<HTMLButtonElement>(null)
  const byDate = new Map(rows.map((row) => [row.post_date, row.payload]))
  const days = dates.flatMap((date) => {
    const day = byDate.get(date)
    return day ? [day] : []
  })
  const selected = byDate.get(selectedDate)
  const maxPosts = Math.max(15, Math.ceil(Math.max(...days.map((day) => day.total_posts)) / 15) * 15)
  const postings = days.reduce((sum, day) => sum + day.total_posts, 0)
  const responsibilityMatches = days.reduce((sum, day) => sum + day.posts_matching_tracked_themes, 0)
  const skillTotals = new Map<string, number>()
  for (const day of days) {
    for (const [skill, count] of Object.entries(day.skill_counts)) {
      skillTotals.set(skill, (skillTotals.get(skill) ?? 0) + count)
    }
  }
  const skillsSeen = skillTotals.size
  const topSkills = Array.from(skillTotals)
    .sort(([skillA, a], [skillB, b]) => b - a || skillLabel(skillA).localeCompare(skillLabel(skillB)))
    .slice(0, 6)
  const focusDate = dateLabel(selectedDate)
  const selectedIndex = dates.indexOf(selectedDate)
  const responsibilities = Object.entries(selected?.responsibilities ?? {})
    .sort(([keyA, a], [keyB, b]) => b.posts - a.posts || keyA.localeCompare(keyB))

  useEffect(() => {
    const viewport = chartViewport.current
    const bar = activeBar.current
    if (!viewport || !bar) return
    const view = viewport.getBoundingClientRect()
    const target = bar.getBoundingClientRect()
    if (target.left < view.left || target.right > view.right) {
      viewport.scrollLeft += target.left - view.left - (view.width - target.width) / 2
    }
  }, [period, selectedDate])

  return (
    <>
      <dl className={showDetails ? "snapshot-metrics" : "snapshot-metrics snapshot-metrics-activity"}>
        <div>
          <dt>{showDetails ? "Postings analyzed" : "Postings in this period"}</dt>
          <dd>{postings}</dd>
        </div>
        {showDetails && (
          <>
            <div>
              <dt>Skills mentioned</dt>
              <dd>{skillsSeen}</dd>
            </div>
            <div>
              <dt>Posts with matched duties</dt>
              <dd>{responsibilityMatches}</dd>
            </div>
          </>
        )}
      </dl>

      <div className={showDetails ? "insights-grid" : "insights-grid insights-grid-activity"}>
        <section className="insights-panel activity-panel" aria-labelledby="activity-title">
          <div className="panel-heading">
            <div>
              <h2 id="activity-title">Posting activity</h2>
              <p>Postings by publication date · UTC</p>
            </div>
            <span className="chart-key"><span />Postings</span>
          </div>
          <div className="chart" aria-label="Daily posting activity">
            <div className="chart-ticks" aria-hidden="true">
              {[maxPosts, Math.round(maxPosts * 2 / 3), Math.round(maxPosts / 3), 0].map((tick) => <span key={tick}>{tick}</span>)}
            </div>
            <div className="chart-viewport" ref={chartViewport}>
              <div className="chart-main" style={{ minWidth: dates.length * 26 - 2 }}>
                <div className="chart-grid" aria-hidden="true"><i /><i /><i /><i /></div>
                <div className="chart-bars" style={{ gridTemplateColumns: "repeat(" + dates.length + ", minmax(0, 1fr))" }}>
                  {dates.map((date) => {
                    const count = byDate.get(date)?.total_posts
                    const selectedBar = date === selectedDate
                    const label = dateLabel(date) + (count === undefined ? ", no saved summary" : ", " + count + " postings")
                    return (
                      <button
                        key={date} className="chart-day" type="button" title={label} aria-label={label}
                        aria-pressed={selectedBar} onClick={() => setFocusedDate(date)} ref={selectedBar ? activeBar : null}
                      >
                        <span className="chart-bar" style={{ height: count === undefined ? 2 : Math.max(3, count / maxPosts * 100) + "%" }}>
                          {selectedBar && count !== undefined && <span className="bar-value">{count}</span>}
                        </span>
                      </button>
                    )
                  })}
                </div>
                <div className="chart-dates" aria-hidden="true" style={{ gridTemplateColumns: "repeat(" + dates.length + ", minmax(0, 1fr))" }}>
                  {dates.map((date, i) => (
                    <span key={date} data-selected={date === selectedDate} data-major={(i === 0 || i === dates.length - 1 || i % (period === 30 ? 5 : 2) === 0) && Math.abs(i - selectedIndex) > 1}>
                      {dateLabel(date, period === 7 ? { month: "short", day: "numeric" } : { day: "numeric" })}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <p className="chart-caption">
            {showDetails ? "Select a date to inspect its responsibilities." : "Select a date to see its posting count."}
            <span className="chart-scroll-hint" data-period={period}> Scroll to see more dates.</span>
          </p>
        </section>

        {showDetails && <section className="insights-panel skills-panel" aria-labelledby="skills-title">
          <div className="panel-heading">
            <div>
              <h2 id="skills-title">Top skills</h2>
              <p>{period} days · {postings} {postings === 1 ? "posting" : "postings"}</p>
            </div>
          </div>
          {topSkills.length > 0 && postings > 0 ? (
            <ul className="skill-ranking">
              {topSkills.map(([key, count]) => (
                <li key={key}>
                  <div><span>{skillLabel(key)}</span><strong>{count}</strong></div>
                  <div className="skill-track" aria-hidden="true"><span style={{ width: count / postings * 100 + "%" }} /></div>
                </li>
              ))}
            </ul>
          ) : <p className="panel-empty">No skill counts saved for this period.</p>}
        </section>}
      </div>

      {showDetails && <section className="insights-panel responsibilities-panel" aria-labelledby="responsibilities-title">
        <div className="panel-heading">
          <div>
            <h2 id="responsibilities-title">Common responsibilities</h2>
            <p>{focusDate} · Open a theme to read its source examples.</p>
          </div>
        </div>
        {responsibilities.length > 0 ? (
          <div className="theme-list" key={selectedDate}>
            {responsibilities.map(([key, item]) => (
              <details className="theme-row" key={key}>
                <summary>
                  <span>{themeLabels[key] ?? key.replaceAll("-", " ")}</span>
                  <strong>{item.posts} {item.posts === 1 ? "post" : "posts"}</strong>
                  <ChevronDown size={16} className="theme-chevron" aria-hidden="true" />
                </summary>
                {item.examples.map((example) => {
                  const source = sourceLink(example.source_url)
                  return (
                    <div className="source-example" key={example.posting_id}>
                      <blockquote>{example.excerpt}</blockquote>
                      {source && <a href={source} target="_blank" rel="noreferrer">View source <ArrowUpRight size={14} /></a>}
                    </div>
                  )
                })}
              </details>
            ))}
          </div>
        ) : <p className="panel-empty">No responsibility examples saved for this date.</p>}
      </section>}
    </>
  )
}

import { useId, useState, useSyncExternalStore } from "react"
import { ArrowUpRight } from "lucide-react"
import { Tabs } from "radix-ui"

import type { InsightExample, InsightThemes, InsightsResult } from "@/api/jobs"
import { qualificationLabel, sourceLink, themeLabels } from "@/lib/job-display"

const categories = [
  { field: "responsibilities", title: "Responsibilities", label: (key: string) => themeLabels[key] ?? key.replaceAll("-", " ") },
  { field: "required_qualifications", title: "Required qualifications", label: qualificationLabel },
  { field: "preferred_qualifications", title: "Preferred qualifications", label: qualificationLabel },
] as const

const narrowLayout = "(max-width: 680px)"

function subscribeToLayout(onChange: () => void) {
  const query = window.matchMedia(narrowLayout)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

function hasInlineExcerpts() {
  return window.matchMedia(narrowLayout).matches
}

export function JobPostingInsights({ date, dateLabel, posting }: {
  date: string
  dateLabel: string
  posting?: InsightsResult["days"][number]["payload"]
}) {
  const headingId = useId()
  const [selection, setSelection] = useState<Partial<Record<(typeof categories)[number]["field"], { date: string; key: string }>>>({})

  return (
    <section className="insights-panel posting-insights-panel" aria-labelledby={headingId}>
      <div className="panel-heading">
        <div>
          <h2 id={headingId}>Job posting insights</h2>
          <p><time dateTime={date}>{dateLabel}</time></p>
        </div>
      </div>
      <Tabs.Root defaultValue="responsibilities">
        <Tabs.List className="posting-insights-tabs" aria-label="Job posting themes">
          {categories.map(({ field, title }) => <Tabs.Trigger key={field} value={field}>{title}</Tabs.Trigger>)}
        </Tabs.List>
        {categories.map(({ field, title, label }) => {
          const saved = selection[field]
          const empty = !posting
            ? "No matching postings on this date."
            : field === "responsibilities" && !posting.posts_with_description
              ? "Responsibility analysis is unavailable for these postings."
              : "No tracked " + title.toLowerCase() + " found on this date."
          return (
            <Tabs.Content key={field} value={field}>
              <ThemeList themes={posting?.[field]} label={label} empty={empty}
                selectedKey={saved?.date === date ? saved.key : undefined}
                onSelect={(key) => setSelection((current) => ({ ...current, [field]: { date, key } }))} />
            </Tabs.Content>
          )
        })}
      </Tabs.Root>
    </section>
  )
}

function ThemeList({ themes, label, empty, selectedKey, onSelect }: {
  themes?: InsightThemes
  label: (key: string) => string
  empty: string
  selectedKey?: string
  onSelect: (key: string) => void
}) {
  const excerptsId = useId()
  const inline = useSyncExternalStore(subscribeToLayout, hasInlineExcerpts)
  const rows = Object.entries(themes ?? {}).sort(([keyA, a], [keyB, b]) => b.posts - a.posts || label(keyA).localeCompare(label(keyB)))
  const current = rows.find(([key]) => key === selectedKey) ?? rows[0]
  if (!current) return <p className="panel-empty">{empty}</p>

  const excerpts = <SourceExcerpts id={excerptsId} examples={current[1].examples ?? []} />

  return (
    <div className="posting-insights-layout">
      <div>
        <div className="theme-heading" aria-hidden="true"><span>Theme</span><span>Posts</span></div>
        <ul className="theme-list">
          {rows.map(([key, { posts }]) => {
            const active = key === current[0]
            return (
              <li key={key}>
                <button type="button" className="theme-button" aria-pressed={active} aria-controls={excerptsId}
                  aria-label={label(key) + ", " + posts + (posts === 1 ? " post" : " posts")} onClick={() => onSelect(key)}>
                  <span>{label(key)}</span><span className="theme-count">{posts}</span>
                </button>
                {inline && active && excerpts}
              </li>
            )
          })}
        </ul>
      </div>
      {!inline && excerpts}
    </div>
  )
}

function SourceExcerpts({ id, examples }: { id: string; examples: InsightExample[] }) {
  return (
    <section className="theme-excerpts" id={id} aria-label="Source excerpts" aria-live="polite">
      {examples.length ? (
        <ul className="source-excerpts">
          {examples.map((example) => {
            const source = sourceLink(example.source_url)
            return (
              <li key={example.posting_id}>
                <blockquote>{example.excerpt}</blockquote>
                {source && <a href={source} target="_blank" rel="noreferrer">View source <ArrowUpRight size={14} aria-hidden="true" /></a>}
              </li>
            )
          })}
        </ul>
      ) : <p className="panel-empty">No source excerpts available.</p>}
    </section>
  )
}

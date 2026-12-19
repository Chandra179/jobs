import { useId, useState, useSyncExternalStore } from "react"
import { ArrowUpRight } from "lucide-react"
import { Tabs } from "radix-ui"

import type { InsightExample, InsightThemes, InsightsResult } from "@/api/jobs"
import { educationLabels, qualificationLabel, skillLabel, sourceLink, themeLabels } from "@/lib/job-display"

type Day = InsightsResult["days"][number]["payload"]

const bands = new Map([
  ["none", "No experience required"], ["under-one", "Less than 1 year"],
  ["one", "1 to under 3 years"], ["three", "3 to under 5 years"],
  ["five", "5 to under 8 years"], ["eight", "8 years or more"],
])

const tabs = [
  {
    id: "responsibilities",
    title: "Responsibilities",
    label: (key: string) => themeLabels[key] ?? key.replaceAll("-", " "),
    groups: [{ field: "responsibilities", heading: undefined, empty: "No tracked responsibilities found on this date." }],
  },
  {
    id: "qualifications",
    title: "Qualifications",
    label: qualificationLabel,
    groups: [
      { field: "required_qualifications", heading: "Required", empty: "No tracked required qualifications found on this date." },
      { field: "preferred_qualifications", heading: "Preferred", empty: "No tracked preferred qualifications found on this date." },
    ],
  },
  {
    id: "experience",
    title: "Experience",
    label: (key: string) => bands.get(key) ?? key,
    groups: [{ field: "experience", heading: "Overall minimum", empty: "No overall experience minimum found on this date." }],
  },
  {
    id: "education",
    title: "Education",
    label: (key: string) => educationLabels[key] ?? key,
    groups: [
      { field: "required_education", heading: "Required", empty: "No required education level found on this date." },
      { field: "preferred_education", heading: "Preferred", empty: "No preferred education level found on this date." },
    ],
  },
] as const

type ThemeGroup = { field: string; heading?: string; empty: string; themes?: InsightThemes }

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
  posting?: Day
}) {
  const headingId = useId()
  const [selection, setSelection] = useState<Partial<Record<(typeof tabs)[number]["id"], { date: string; key: string }>>>({})

  return (
    <section className="insights-panel posting-insights-panel" aria-labelledby={headingId}>
      <div className="panel-heading">
        <div>
          <h2 id={headingId}>Job posting insights</h2>
          <p><time dateTime={date}>{dateLabel}</time>
            {posting && <> · {posting.posts_with_description ?? 0} of {posting.total_posts} postings analyzed</>}
          </p>
        </div>
      </div>
      <Tabs.Root defaultValue="responsibilities">
        <Tabs.List className="posting-insights-tabs" aria-label="Job posting themes">
          {tabs.map(({ id, title }) => <Tabs.Trigger key={id} value={id}>{title}</Tabs.Trigger>)}
          <Tabs.Trigger value="skills">Top skills</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="skills"><DailySkills posting={posting} /></Tabs.Content>
        {tabs.map(({ id, label, groups }) => {
          const saved = selection[id]
          return (
            <Tabs.Content key={id} value={id}>
              {posting && id === "responsibilities" && posting.posts_with_responsibility_candidates !== undefined &&
                <p className="insight-note">Found duties in {posting.posts_with_responsibility_candidates} postings.
                  {" "}Matched known themes in {posting.posts_matching_tracked_themes}.</p>}
              {posting && id === "education" && <p className="insight-note">A posting can list several acceptable degrees.</p>}
              {posting ? (
                <ThemeList groups={groups.map((group) => ({
                  ...group,
                  themes: posting[group.field],
                  empty: group.field === "responsibilities" && !posting.posts_with_description
                    ? "Responsibility analysis is unavailable for these postings."
                    : group.empty,
                }))} label={label}
                  selectedKey={saved?.date === date ? saved.key : undefined}
                  onSelect={(key) => setSelection((current) => ({ ...current, [id]: { date, key } }))} />
              ) : <p className="panel-empty">No matching postings on this date.</p>}
            </Tabs.Content>
          )
        })}
      </Tabs.Root>
    </section>
  )
}

function DailySkills({ posting }: { posting?: Day }) {
  const rows = Object.entries(posting?.skill_counts ?? {})
    .sort(([a, x], [b, y]) => y - x || skillLabel(a).localeCompare(skillLabel(b)))
  if (!posting || !rows.length) return <p className="panel-empty">No tracked skills on this date.</p>
  return (
    <div className="daily-skills">
      <table>
        <caption>Posting counts by skill. A posting may mention a skill in both qualification groups.</caption>
        <thead><tr><th>Skill</th><th>Mentioned</th><th>Required</th><th>Preferred</th></tr></thead>
        <tbody>{rows.map(([key, count]) => (
          <tr key={key}>
            <th scope="row">{skillLabel(key)}</th>
            <td>{count}</td>
            <td>{posting.required_qualifications?.[key]?.posts ?? 0}</td>
            <td>{posting.preferred_qualifications?.[key]?.posts ?? 0}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

function ThemeList({ groups, label, selectedKey, onSelect }: {
  groups: ThemeGroup[]
  label: (key: string) => string
  selectedKey?: string
  onSelect: (key: string) => void
}) {
  const excerptsId = useId()
  const inline = useSyncExternalStore(subscribeToLayout, hasInlineExcerpts)
  const sections = groups.map(({ field, heading, empty, themes }) => ({
    field, heading, empty,
    rows: Object.entries(themes ?? {})
      .map(([key, item]) => ({ ...item, key, id: field + ":" + key, name: label(key) }))
      .sort((a, b) => field === "experience"
        ? [...bands.keys()].indexOf(a.key) - [...bands.keys()].indexOf(b.key)
        : b.posts - a.posts || a.name.localeCompare(b.name)),
  }))
  const rows = sections.flatMap((section) => section.rows)
  const current = rows.find(({ id }) => id === selectedKey) ?? rows[0]

  const excerpts = current && <SourceExcerpts id={excerptsId} examples={current.examples ?? []} />

  return (
    <div className="posting-insights-layout">
      <div>
        {current && <div className="theme-heading" aria-hidden="true"><span>Theme</span><span>Posts</span></div>}
        {sections.map(({ field, heading, empty, rows }) => (
          <div className="theme-group" key={field}>
            {heading && <h3>{heading}</h3>}
            {rows.length ? (
              <ul className="theme-list" aria-label={heading}>
                {rows.map(({ id, name, posts }) => {
                  const active = id === current?.id
                  return (
                    <li key={id}>
                      <button type="button" className="theme-button" aria-pressed={active} aria-controls={excerptsId}
                        aria-label={name + ", " + posts + (posts === 1 ? " post" : " posts")} onClick={() => onSelect(id)}>
                        <span>{name}</span><span className="theme-count">{posts}</span>
                      </button>
                      {inline && active && excerpts}
                    </li>
                  )
                })}
              </ul>
            ) : <p className="panel-empty">{empty}</p>}
          </div>
        ))}
      </div>
      {!inline && excerpts}
    </div>
  )
}

function SourceExcerpts({ id, examples }: { id: string; examples: InsightExample[] }) {
  return (
    <section className="theme-excerpts" id={id} aria-label="Source excerpts" aria-live="polite">
      {examples.length ? (
        <ul className="source-excerpts" role="list">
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

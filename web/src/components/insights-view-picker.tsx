import { useRef, useState } from "react"
import { Check, ChevronDown, History, LayoutGrid, Search, X } from "lucide-react"
import { AlertDialog, Dialog } from "radix-ui"

import type { RecentSearch } from "@/lib/job-search"

function ViewDetails({ title, detail }: { title: string; detail?: string }) {
  return (
    <span className="insights-view-label">
      <span>{title}</span>
      {detail && <small>{detail}</small>}
    </span>
  )
}

export function InsightsViewPicker({ recent, selected, onChange, onRemove, onClear }: {
  recent: RecentSearch[]
  selected?: RecentSearch
  onChange: (search?: RecentSearch) => void
  onRemove: (id: string) => void
  onClear: () => void
}) {
  const [query, setQuery] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const term = query.trim().toLowerCase()
  const matches = recent.filter(({ title, filters }) => (title + " " + filters).toLowerCase().includes(term))
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const groups: Record<string, RecentSearch[]> = { Today: [], Yesterday: [], Earlier: [] }
  for (const search of matches) {
    const time = search.searchedAt ?? 0
    const label = time >= today.getTime() ? "Today" : time >= yesterday.getTime() ? "Yesterday" : "Earlier"
    groups[label].push(search)
  }

  return (
    <div className="insights-view">
      <span id="insights-view-label">Insights view</span>
      <Dialog.Root onOpenChange={(open) => { if (open) setQuery("") }}>
        <Dialog.Trigger className="insights-view-trigger" aria-labelledby="insights-view-label insights-view-current">
          <span id="insights-view-current">
            <ViewDetails title={selected?.title ?? "All jobs"} detail={selected?.filters} />
          </span>
          <ChevronDown size={17} aria-hidden="true" />
        </Dialog.Trigger>
        <Dialog.Overlay className="insights-backdrop" />
        <Dialog.Content className="insights-dialog" aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            input.current?.focus({ preventScroll: true })
          }}>
          <div className="insights-dialog-header">
            <Dialog.Title>Search history</Dialog.Title>
            <Dialog.Close className="insights-icon" aria-label="Close search history"><X size={20} /></Dialog.Close>
          </div>
          <label className="job-search insights-find">
            <Search size={18} aria-hidden="true" />
            <input ref={input} type="search" value={query} placeholder="Search by title, source or filter"
              aria-label="Search by title, source or filter" onChange={(event) => setQuery(event.target.value)} />
          </label>
          <Dialog.Close className="insights-view-option" aria-pressed={!selected} onClick={() => onChange()}>
            <LayoutGrid size={18} aria-hidden="true" />
            <ViewDetails title="All jobs" detail="Across all job sources" />
            {!selected && <Check size={18} aria-hidden="true" />}
          </Dialog.Close>
          <div className="insights-history" key={term}>
            {Object.entries(groups).filter(([, items]) => items.length).map(([label, searches]) => (
              <section key={label}>
                <h3>{label}</h3>
                {searches.map((search) => (
                  <div key={search.id} className="insights-history-row">
                    <Dialog.Close className="insights-view-option" aria-pressed={selected?.id === search.id}
                      onClick={() => onChange(search)}>
                      <History size={17} aria-hidden="true" />
                      <ViewDetails title={search.title} detail={search.filters} />
                      {selected?.id === search.id && <Check size={18} aria-hidden="true" />}
                    </Dialog.Close>
                    <button type="button" className="insights-icon" aria-label={`Remove ${search.title} ${search.filters} from history`}
                      onClick={() => { onRemove(search.id); input.current?.focus({ preventScroll: true }) }}>
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </section>
            ))}
            {!matches.length && <p>{recent.length ? "No matches. Try another title or filter." : "Submitted searches appear here."}</p>}
          </div>
          <div className="insights-dialog-footer">
            <span role="status">{term && matches.length + " of "}{recent.length} {recent.length === 1 ? "search" : "searches"}</span>
            {recent.length > 0 && (
              <AlertDialog.Root>
                <AlertDialog.Trigger>Clear history</AlertDialog.Trigger>
                <AlertDialog.Overlay className="insights-backdrop" />
                <AlertDialog.Content className="insights-dialog insights-confirm"
                  onCloseAutoFocus={(event) => { event.preventDefault(); input.current?.focus() }}>
                  <AlertDialog.Title>Clear all search history?</AlertDialog.Title>
                  <AlertDialog.Description>This removes all searches saved in this browser. Your current view stays active.</AlertDialog.Description>
                  <div>
                    <AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
                    <AlertDialog.Action onClick={onClear}>Clear all</AlertDialog.Action>
                  </div>
                </AlertDialog.Content>
              </AlertDialog.Root>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Root>
    </div>
  )
}

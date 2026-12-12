import { useRef, useState } from "react"
import { ChevronDown, Search } from "lucide-react"
import { Popover } from "radix-ui"

import type { JobPlatform } from "@/api/jobs"
import { platformSelectionLabel } from "@/lib/job-search"

export function PlatformPicker({ platforms, selected, onChange, open, onOpenChange, error, retry }: {
  platforms?: JobPlatform[]
  selected: string[]
  onChange: (sources: string[]) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  error?: string
  retry: () => void
}) {
  const [query, setQuery] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const label = platformSelectionLabel(selected)
  const term = query.trim().toLowerCase()
  const matches = platforms?.filter((platform) => platform.name.toLowerCase().includes(term))

  return (
    <Popover.Root open={open} onOpenChange={(next) => {
      if (next) setQuery("")
      onOpenChange(next)
    }}>
      <Popover.Trigger className="select-control platform-trigger" aria-label={"Platform filter: " + label}>
        <span>{label}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Content className="platform-panel" align="end" sideOffset={8} collisionPadding={12}
        aria-label="Job platforms" onOpenAutoFocus={(event) => {
          event.preventDefault()
          input.current?.focus()
        }}>
        <div className="platform-panel-heading">
          <strong>Platforms</strong>
          <button type="button" className="platform-clear" disabled={!selected.length} onClick={() => onChange([])}>Use all</button>
        </div>
        <label className="job-search platform-find">
          <Search size={16} aria-hidden="true" />
          <input ref={input} type="search" value={query} aria-label="Find a platform" placeholder="Find a platform"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault() }} />
        </label>
        <div className="platform-options">
          {matches?.map(({ id, name }) => (
            <label className="platform-option" key={id}>
              <input type="checkbox" checked={selected.includes(id)} onChange={(event) =>
                onChange(event.target.checked ? [...selected, id] : selected.filter((source) => source !== id))} />
              {name}
            </label>
          ))}
          {matches?.length === 0 && <p role="status">{platforms?.length ? "No matching platforms." : "No platforms are enabled."}</p>}
          {error && <p role="status">Could not load platforms. <button type="button" className="platform-clear" onClick={retry}>Retry</button></p>}
          {!platforms && !error && <p role="status">Loading platforms…</p>}
        </div>
      </Popover.Content>
    </Popover.Root>
  )
}

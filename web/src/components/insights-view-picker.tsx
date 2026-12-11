import { Check, ChevronDown } from "lucide-react"
import { DropdownMenu } from "radix-ui"

import type { RecentSearch } from "@/lib/job-search"

function ViewDetails({ title, detail }: { title: string; detail?: string }) {
  return (
    <span className="insights-view-label">
      <span>{title}</span>
      {detail && <small>{detail}</small>}
    </span>
  )
}

export function InsightsViewPicker({ recent, selected, onChange }: {
  recent: RecentSearch[]
  selected?: RecentSearch
  onChange: (id: string) => void
}) {
  return (
    <div className="insights-view">
      <span id="insights-view-label">Insights view</span>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger className="insights-view-trigger" aria-labelledby="insights-view-label insights-view-current">
          <span id="insights-view-current">
            <ViewDetails title={selected?.title ?? "All jobs"} detail={selected?.filters} />
          </span>
          <ChevronDown size={17} aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content className="insights-view-menu" align="start" sideOffset={6} collisionPadding={12} aria-label="Insights views">
          <DropdownMenu.RadioGroup value={selected?.id ?? "all"} onValueChange={onChange}>
            <DropdownMenu.RadioItem className="insights-view-option" value="all" textValue="All jobs">
              <ViewDetails title="All jobs" detail="Across all job sources" />
              <DropdownMenu.ItemIndicator><Check size={17} aria-hidden="true" /></DropdownMenu.ItemIndicator>
            </DropdownMenu.RadioItem>
            <DropdownMenu.Separator className="insights-view-separator" />
            <DropdownMenu.Label className="insights-view-group-label">Recent searches</DropdownMenu.Label>
            {recent.length === 0 && <p className="insights-view-empty">Submitted searches appear here.</p>}
            {recent.map((search) => (
              <DropdownMenu.RadioItem key={search.id} className="insights-view-option" value={search.id} textValue={search.title}>
                <ViewDetails title={search.title} detail={search.filters} />
                <DropdownMenu.ItemIndicator><Check size={17} aria-hidden="true" /></DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  )
}

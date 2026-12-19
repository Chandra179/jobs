import { useEffect, useState } from "react"
import { TrendingUp, BarChart3, Bookmark, PanelLeft, Search } from "lucide-react"
import { NavLink, Outlet, useLocation } from "react-router-dom"

import type { Job } from "@/api/jobs"
import { useSearchInsights } from "@/api/use-search-insights"
import type { InsightPeriod } from "@/lib/job-search"

const navigation = [
  { label: "Market insights", to: "/", icon: BarChart3 },
  { label: "Intelligence", to: "/intelligence", icon: TrendingUp },
  { label: "Browse jobs", to: "/jobs", icon: Search },
  { label: "Saved jobs", to: "/saved", icon: Bookmark },
]

const storageKey = "jobs-saved"
const sidebarKey = "jobs-sidebar-collapsed"

function Sidebar({ browseUrl }: { browseUrl: string }) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(sidebarKey) === "true"
    } catch {
      return false
    }
  })
  const toggle = () => setCollapsed(value => !value)
  const action = collapsed ? "Expand sidebar" : "Collapse sidebar"

  useEffect(() => {
    try {
      localStorage.setItem(sidebarKey, String(collapsed))
    } catch {
      // The sidebar still works when storage is unavailable.
    }
  }, [collapsed])

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.altKey || event.metaKey ||
        !event.ctrlKey || !event.shiftKey || event.code !== "KeyS" ||
        !window.matchMedia("(width > 920px)").matches || document.querySelector('[role="dialog"]')) return
      event.preventDefault()
      setCollapsed(value => !value)
    }
    window.addEventListener("keydown", shortcut)
    return () => window.removeEventListener("keydown", shortcut)
  }, [])

  return (
    <aside className="workspace-sidebar" data-collapsed={collapsed}>
      <div className="sidebar-header">
        <NavLink className="wordmark" to="/" aria-label="Jobs home">
          <img src={`${import.meta.env.BASE_URL}jobs-bookmark.svg`} width={36} height={36} alt="" />
          Jobs
        </NavLink>
        <button type="button" className="sidebar-toggle" aria-controls="workspace-nav"
          aria-expanded={!collapsed} aria-label={action} aria-keyshortcuts="Control+Shift+S" onClick={toggle}>
          <PanelLeft size={20} aria-hidden="true" />
          <span className="sidebar-tip" aria-hidden="true">{action} <kbd>Ctrl+Shift+S</kbd></span>
        </button>
      </div>
      <nav id="workspace-nav" className="workspace-nav" aria-label="Main navigation">
        {navigation.map(({ icon: Icon, label, to }) => (
          <NavLink className="workspace-link" end key={to} to={to === "/jobs" ? browseUrl : to} aria-label={label}>
            <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </aside>
  )
}

function storedJobs(): Job[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]")
    return Array.isArray(stored) ? stored.filter((job): job is Job =>
      job && typeof job.id === "string" && typeof job.title === "string" && typeof job.source === "string",
    ) : []
  } catch {
    return []
  }
}

export type Workspace = {
  browseUrl: string
  draft: URLSearchParams | null
  setDraft: (draft: URLSearchParams | null) => void
  saved: Job[]
  toggleSaved: (job: Job) => void
  searchInsights: ReturnType<typeof useSearchInsights>
  period: InsightPeriod
  setPeriod: (period: InsightPeriod) => void
}

export function AppShell() {
  const { pathname, search } = useLocation()
  const [browseQuery, setBrowseQuery] = useState("")
  const [draft, setDraft] = useState<URLSearchParams | null>(null)
  const [saved, setSaved] = useState(storedJobs)
  const [storageError, setStorageError] = useState(false)
  const searchInsights = useSearchInsights()
  const [period, setPeriod] = useState<InsightPeriod>(7)

  // Keep the submitted URL across routes. A different search supersedes its draft.
  if (pathname === "/jobs" && search !== browseQuery) {
    setBrowseQuery(search)
    const previous = new URLSearchParams(browseQuery)
    const next = new URLSearchParams(search)
    previous.delete("page")
    next.delete("page")
    if (previous.toString() !== next.toString()) setDraft(null)
  }
  const browseUrl = "/jobs" + browseQuery

  function toggleSaved(job: Job) {
    const next = saved.some((item) => item.id === job.id)
      ? saved.filter((item) => item.id !== job.id)
      : [...saved, job]
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
    setSaved(next)
  }

  return (
    <div className="workspace">
      <Sidebar browseUrl={browseUrl} />
      <main className="workspace-main" id="main">
        {storageError && <p className="storage-notice" role="status">Your browser could not save this change. It may be lost when you reload.</p>}
        <Outlet context={{ browseUrl, draft, setDraft, saved, toggleSaved, searchInsights, period, setPeriod }} />
      </main>
    </div>
  )
}

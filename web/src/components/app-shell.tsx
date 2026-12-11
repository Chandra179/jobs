import { useState } from "react"
import { BarChart3, Bookmark, BriefcaseBusiness, Search } from "lucide-react"
import { NavLink, Outlet } from "react-router-dom"

import type { Job } from "@/api/jobs"

const navigation = [
  { label: "Market insights", to: "/", icon: BarChart3 },
  { label: "Browse jobs", to: "/jobs", icon: Search },
  { label: "Saved jobs", to: "/saved", icon: Bookmark },
]

const storageKey = "jobs-saved"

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

export type Workspace = { saved: Job[]; toggleSaved: (job: Job) => void }

export function AppShell() {
  const [saved, setSaved] = useState(storedJobs)
  const [storageError, setStorageError] = useState(false)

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
      <aside className="workspace-sidebar">
        <NavLink className="wordmark" to="/" aria-label="Jobs home">
          <span className="wordmark-icon"><BriefcaseBusiness size={19} strokeWidth={2.1} /></span>
          Jobs
        </NavLink>
        <nav className="workspace-nav" aria-label="Main navigation">
          {navigation.map(({ icon: Icon, label, to }) => (
            <NavLink className="workspace-link" end key={to} to={to}>
              <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="workspace-main" id="main">
        {storageError && <p className="storage-notice" role="status">Your browser could not save this change. It may be lost when you reload.</p>}
        <Outlet context={{ saved, toggleSaved }} />
      </main>
    </div>
  )
}

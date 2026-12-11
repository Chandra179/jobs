import { useCallback, useEffect, useRef, useState } from "react"

import { apiRequest } from "@/api/client"
import type { InsightsResult } from "@/api/jobs"
import { describeSearch, insightsParams, type RecentSearch } from "@/lib/job-search"

const storageKey = "jobs-recent-searches"
const limit = 3
const cacheLifetime = 5 * 60_000
type SearchInsight = { data?: InsightsResult; error?: string; end: string }
type Request = { controller: AbortController; end: string; expiresAt: number }

function storedSearches() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]")
    if (!Array.isArray(saved)) return []
    const searches = new Map<string, RecentSearch>()
    for (const query of saved) {
      if (typeof query !== "string" || query.length > 2500) continue
      const search = describeSearch(new URLSearchParams(query))
      if (search && !searches.has(search.id)) searches.set(search.id, search)
      if (searches.size === limit) break
    }
    return Array.from(searches.values())
  } catch {
    return []
  }
}

export function useSearchInsights() {
  const [recent, setRecent] = useState(storedSearches)
  const history = useRef(recent)
  const [results, setResults] = useState<Record<string, SearchInsight>>({})
  const requests = useRef(new Map<string, Request>())

  useEffect(() => {
    const active = requests.current
    return () => {
      for (const request of active.values()) request.controller.abort()
      active.clear()
    }
  }, [])

  const loadSearchInsights = useCallback((search: RecentSearch, end: string, force = false) => {
    const previous = requests.current.get(search.id)
    if (!force && previous?.end === end && previous.expiresAt > Date.now()) return
    previous?.controller.abort()
    const controller = new AbortController()
    const request = { controller, end, expiresAt: Infinity }
    requests.current.set(search.id, request)
    setResults((current) => ({ ...current, [search.id]: { end } }))
    apiRequest<InsightsResult>("/jobs/insights?" + insightsParams("search", end, search.query), { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return
        request.expiresAt = Date.now() + cacheLifetime
        setResults((current) => ({ ...current, [search.id]: { data, end } }))
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        requests.current.delete(search.id)
        setResults((current) => ({
          ...current, [search.id]: { error: error instanceof Error ? error.message : "Request failed.", end },
        }))
      })
  }, [])

  function rememberSearch(params: URLSearchParams) {
    const search = describeSearch(params)
    if (!search) return undefined
    const next = [search, ...history.current.filter((item) => item.id !== search.id)]
    const removed = next.length > limit ? next.pop() : undefined
    history.current = next
    setRecent(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next.map((item) => item.query)))
    } catch {
      // History remains available in memory for this visit.
    }
    if (removed) {
      requests.current.get(removed.id)?.controller.abort()
      requests.current.delete(removed.id)
      setResults((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== removed.id)))
    }
    loadSearchInsights(search, new Date().toISOString().slice(0, 10))
    return search
  }

  return { recent, results, rememberSearch, loadSearchInsights }
}

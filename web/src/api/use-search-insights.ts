import { useCallback, useEffect, useRef, useState } from "react"

import { apiRequest } from "@/api/client"
import type { InsightsResult } from "@/api/jobs"
import { describeSearch, insightsParams, type RecentSearch } from "@/lib/job-search"

const storageKey = "jobs-recent-searches"
const limit = 100
const cacheLimit = 3
const cacheLifetime = 5 * 60_000
type SearchInsight = { data?: InsightsResult; error?: string; end: string }
type Request = { controller: AbortController; end: string; expiresAt: number }

function storedSearches() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]")
    if (!Array.isArray(saved)) return []
    const searches = new Map<string, RecentSearch>()
    for (const entry of saved) {
      const query = typeof entry === "string" ? entry : entry?.query
      if (typeof query !== "string" || query.length > 2500) continue
      const search = describeSearch(new URLSearchParams(query))
      if (search && !searches.has(search.id)) {
        if (typeof entry.searchedAt === "number") search.searchedAt = entry.searchedAt
        searches.set(search.id, search)
      }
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
    requests.current.delete(search.id)
    const oldest = requests.current.keys().next().value
    if (oldest && requests.current.size >= cacheLimit) {
      requests.current.get(oldest)?.controller.abort()
      requests.current.delete(oldest)
    }
    const controller = new AbortController()
    const request = { controller, end, expiresAt: Infinity }
    requests.current.set(search.id, request)
    const retained = new Set(requests.current.keys())
    setResults((current) => ({
      ...Object.fromEntries(Object.entries(current).filter(([id]) => retained.has(id))),
      [search.id]: { end },
    }))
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

  function saveHistory(next: RecentSearch[]) {
    history.current = next
    setRecent(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next.map(({ query, searchedAt }) => ({ query, searchedAt }))))
    } catch {
      // History remains available in memory for this visit.
    }
  }

  function removeSearch(id: string) {
    saveHistory(history.current.filter((item) => item.id !== id))
  }

  function clearHistory() {
    saveHistory([])
  }

  function rememberSearch(params: URLSearchParams) {
    const search = describeSearch(params)
    if (!search) return undefined
    search.searchedAt = Date.now()
    saveHistory([search, ...history.current.filter((item) => item.id !== search.id)].slice(0, limit))
    loadSearchInsights(search, new Date().toISOString().slice(0, 10))
    return search
  }

  return { recent, results, rememberSearch, loadSearchInsights, removeSearch, clearHistory }
}

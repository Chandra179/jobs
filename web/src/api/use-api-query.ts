import { useEffect, useState } from "react"

import { apiRequest } from "./client"

type Result<T> = { data: T; error?: never } | { data?: never; error: string }

export function useApiQuery<T>(path: string | null) {
  const [attempt, setAttempt] = useState(0)
  const [response, setResponse] = useState<{ key: string; result: Result<T> }>()
  const key = path === null ? null : attempt + ":" + path

  useEffect(() => {
    if (path === null || key === null) return

    const controller = new AbortController()
    apiRequest<T>(path, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setResponse({ key, result: { data } })
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        const message = error instanceof Error ? error.message : "Request failed."
        setResponse({ key, result: { error: message } })
      },
    )

    return () => controller.abort()
  }, [key, path])

  const result = response?.key === key ? response.result : undefined
  return {
    data: result?.data,
    error: result?.error,
    loading: key !== null && result === undefined,
    retry: () => setAttempt((value) => value + 1),
  }
}

export const jobRecencyOptions = [
  ["24h", "Last 24 hours"],
  ["week", "This week"],
  ["month", "This month"],
] as const

type JobRecency = typeof jobRecencyOptions[number][0]

export function recencyStart(period: JobRecency, now: number) {
  if (period === "24h") return now - 24 * 60 * 60 * 1000
  const start = new Date(now)
  start.setUTCHours(0, 0, 0, 0)
  start.setUTCDate(period === "month" ? 1 : start.getUTCDate() - (start.getUTCDay() + 6) % 7)
  return start.getTime()
}

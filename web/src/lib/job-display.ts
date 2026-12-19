import responsibilityThemes from "../../../server/internal/processor/responsibility-themes.json"
import educationThemes from "../../../server/internal/processor/education-themes.json"
import qualificationThemes from "../../../server/internal/processor/qualification-themes.json"

const skillLabels: Record<string, string> = {
  aws: "AWS", azure: "Azure", "c#": "C#", "c++": "C++", docker: "Docker", go: "Go",
  "google-cloud": "Google Cloud", java: "Java", javascript: "JavaScript", kafka: "Kafka",
  kubernetes: "Kubernetes", mysql: "MySQL", postgresql: "PostgreSQL", python: "Python",
  react: "React", redis: "Redis", sql: "SQL", terraform: "Terraform", typescript: "TypeScript",
}

export const themeLabels = Object.fromEntries(responsibilityThemes.map(([key, label]) => [key, label]))
export const educationLabels = Object.fromEntries(educationThemes.map(([key, label]) => [key, label]))

export function skillLabel(key: string) {
  return skillLabels[key] ?? key
}

const qualificationLabels = new Map(qualificationThemes.map(([key, label]) => [key, label]))

export function qualificationLabel(key: string) {
  return qualificationLabels.get(key) ?? skillLabel(key)
}

export function dateLabel(date: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(date))
}

export function trendDates(end: string, length: number) {
  return Array.from({ length }, (_, i) => {
    const date = new Date(end)
    date.setUTCDate(date.getUTCDate() - length + i + 1)
    return date.toISOString().slice(0, 10)
  })
}

export function sourceLink(value?: string) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined
  } catch {
    return undefined
  }
}

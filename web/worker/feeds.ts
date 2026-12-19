import { platformName } from "../shared/job-platforms.ts"

const stripe = "greenhouse"
const himalayas = "himalayas"
export const additionalFeeds = [
  { source: "jobicy", url: "https://jobicy.com/api/jobs?count=100" },
  { source: "remotive", url: "https://remotive.com/api/remote-jobs", intervalHours: 6 },
  { source: "remote-ok", url: "https://remoteok.com/api" },
  { source: "we-work-remotely", url: "https://weworkremotely.com/remote-jobs.rss", format: "rss" },
  { source: "arbeitnow", url: "https://www.arbeitnow.com/api/job-board-api" },
  { source: "python-jobs", url: "https://www.python.org/jobs/feed/rss/", format: "rss" },
  { source: "hacker-news", url: "https://hacker-news.firebaseio.com/v0/jobstories.json", details: "hacker-news" },
  { source: "lever", board: "palantir", url: "https://api.lever.co/v0/postings/palantir?limit=100&mode=json" },
  { source: "ashby", board: "ashby", url: "https://api.ashbyhq.com/posting-api/job-board/ashby?includeCompensation=true" },
  { source: "smartrecruiters", board: "BoschGroup", url: "https://api.smartrecruiters.com/v1/companies/BoschGroup/postings?limit=10", details: "smartrecruiters" },
  { source: "recruitee", board: "bunq", url: "https://bunq.recruitee.com/api/offers/" },
  { source: "workable", board: "epignosis", url: "https://apply.workable.com/api/v1/widget/accounts/epignosis?details=true" },
  { source: "tokyodev", url: "https://www.tokyodev.com/jobs/atom.xml", format: "atom" },
  { source: "germantechjobs", url: "https://germantechjobs.de/rss", format: "rss" },
  { source: "swissdevjobs", url: "https://swissdevjobs.ch/rss", format: "rss" },
  { source: "working-nomads", url: "https://www.workingnomads.com/api/exposed_jobs/" },
  { source: "awesome-jobs-vietnam", url: "https://api.github.com/repos/awesome-jobs/vietnam/issues?per_page=30&state=open" },
  { source: "taiwan-frontend-jobs", url: "https://api.github.com/repos/f2etw/jobs/issues?per_page=30&state=open" },
] as const

const fungsi = { source: "fungsi-id", url: "https://api.fungsi.id/mcp" } as const

const jooble = { source: "jooble", url: "https://id.jooble.org/api/" } as const

export const jsearch = {
  source: "jsearch",
  url: "https://api.openwebninja.com/jsearch/search-v2?query=lowongan+kerja+di+Indonesia&country=id&num_pages=3",
  intervalHours: 12,
} as const

export type Source = typeof jooble.source | typeof jsearch.source | typeof fungsi.source | typeof stripe | typeof himalayas | (typeof additionalFeeds)[number]["source"]
export type Feed = {
  source: Source
  url: string
  board?: string
  format?: "rss" | "atom"
  details?: "hacker-news" | "smartrecruiters"
  intervalHours?: number
}
export const feeds: readonly Feed[] = [
  { source: stripe, board: "stripe", url: "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true" },
  { source: himalayas, url: "https://himalayas.app/jobs/api/search" },
  ...additionalFeeds,
  fungsi,
  jsearch,
  jooble,
]

export function listPlatforms(includeJSearch = false, includeJooble = false) {
  const enabled = feeds.filter(feed => (includeJSearch || feed !== jsearch) && (includeJooble || feed !== jooble))
  return Response.json({ platforms: enabled.map(({ source }) => ({ id: source, name: platformName(source) })) })
}

export const refreshCron = "*/3 * * * *"
export const indonesiaCron = "1-59/6 * * * *"
// Keep Stripe on the hour and Himalayas at minute 15. Each of the other
// feeds shares the trigger but has its own three-minute slot.
const hourly = [feeds[0], ...additionalFeeds.slice(0, 4), feeds[1], ...additionalFeeds.slice(4)]

export function scheduledFeed(cron: string, scheduledTime: number): Feed | undefined {
  // Cloudflare can still deliver the prior triggers while the new one propagates.
  if (cron === "0 * * * *") return feeds[0]
  if (cron === "15 * * * *") return feeds[1]
  // Stagger the two imports to keep each invocation within the Worker CPU budget.
  if (cron === indonesiaCron) return new Date(scheduledTime).getUTCMinutes() % 12 === 1 ? fungsi : jooble
  if (cron !== refreshCron) return
  const minute = new Date(scheduledTime).getUTCMinutes()
  return hourly[Math.floor(minute / 3)]
}

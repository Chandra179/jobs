import { XMLParser, XMLValidator } from "fast-xml-parser"

import { hasDescriptionMarkup, normalizeDescriptionText, parseDescription } from "../shared/description-markup.ts"
import { extractExperience } from "./experience.ts"
import type { Feed, Source } from "./feeds.ts"
import type { Posting } from "./types.ts"

export type VendorRecord = Record<string, unknown>
type Fields = {
  collection?: string; id?: string; title: string; company?: string; location?: string
  employment?: string; description?: string; plain?: boolean; url?: string; apply?: string
  published?: string; updated?: string; expires?: string; tags?: string
}

const jsonFields: Partial<Record<Source, Fields>> = {
  jooble: { collection: "jobs", id: "id", title: "title", company: "company", location: "location",
    employment: "type", description: "snippet", url: "link", updated: "updated" },
  jsearch: { collection: "jobs", id: "job_id", title: "job_title", company: "employer_name",
    employment: "job_employment_type", description: "job_description", plain: true, location: "job_location",
    url: "job_apply_link", apply: "job_apply_link", published: "job_posted_at_datetime_utc" },
  "fungsi-id": { collection: "jobs", id: "slug", title: "title", company: "company", employment: "type",
    url: "url", published: "published", tags: "categories" },
  jobicy: { collection: "jobs", id: "id", title: "jobTitle", company: "companyName", location: "jobGeo", employment: "jobType", description: "jobDescription", url: "url", published: "pubDate", expires: "expiryDate", tags: "jobIndustry" },
  himalayas: { collection: "jobs", id: "guid", title: "title", company: "companyName", employment: "employmentType", description: "description", url: "applicationLink", apply: "applicationLink", published: "pubDate", expires: "expiryDate", tags: "categories" },
  remotive: { collection: "jobs", id: "id", title: "title", company: "company_name", location: "candidate_required_location", employment: "job_type", description: "description", url: "url", published: "publication_date", tags: "tags" },
  arbeitnow: { collection: "data", id: "slug", title: "title", company: "company_name", location: "location", employment: "job_types", description: "description", url: "url", published: "created_at", tags: "tags" },
  "remote-ok": { id: "id", title: "position", company: "company", location: "location", description: "description", url: "url", apply: "apply_url", published: "date", tags: "tags" },
  greenhouse: { collection: "jobs", id: "id", title: "title", company: "company_name", location: "location.name", description: "content", url: "absolute_url", published: "first_published", updated: "updated_at", expires: "application_deadline" },
  lever: { id: "id", title: "text", location: "categories.location", employment: "categories.commitment", description: "descriptionPlain", plain: true, url: "hostedUrl", apply: "applyUrl", published: "createdAt" },
  ashby: { collection: "jobs", id: "id", title: "title", location: "location", employment: "employmentType", description: "descriptionPlain", plain: true, url: "jobUrl", apply: "applyUrl", published: "publishedAt" },
  smartrecruiters: { collection: "content", id: "id", title: "name", company: "company.name", location: "location.fullLocation", employment: "typeOfEmployment.label", url: "postingUrl", apply: "applyUrl", published: "releasedDate" },
  recruitee: { collection: "offers", id: "id", title: "title", company: "company_name", location: "location", employment: "employment_type_code", description: "description", url: "careers_url", apply: "careers_apply_url", published: "published_at", expires: "close_at", tags: "tags" },
  workable: { collection: "jobs", id: "shortcode", title: "title", employment: "employment_type", description: "description", url: "url", apply: "application_url", published: "published_on" },
  "working-nomads": { title: "title", company: "company_name", location: "location", description: "description", url: "url", published: "pub_date", tags: "tags" },
  "awesome-jobs-vietnam": { id: "number", title: "title", description: "body", plain: true, url: "html_url", published: "created_at" },
  "taiwan-frontend-jobs": { id: "number", title: "title", description: "body", plain: true, url: "html_url", published: "created_at" },
  "hacker-news": { id: "id", title: "title", description: "text", apply: "url", published: "time" },
}

const rss: Fields = { id: "guid", title: "title", location: "region", employment: "type", description: "description", url: "link", published: "pubDate", expires: "expires_at" }
const atom: Fields = { id: "id", title: "title", company: "author.name", description: "summary", published: "published", updated: "updated" }
const remoteSources = new Set<Source>(["jobicy", "himalayas", "remotive", "remote-ok", "working-nomads", "we-work-remotely"])

function fieldsFor(feed: Feed): Fields {
  if (feed.format === "rss") return rss
  if (feed.format === "atom") return atom
  const fields = jsonFields[feed.source]
  if (!fields) throw new Error("Missing vendor field configuration for " + feed.source)
  return fields
}

export function record(value: unknown): VendorRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as VendorRecord : {}
}

function read(row: VendorRecord, path?: string): unknown {
  if (!path) return undefined
  return path.split(".").reduce<unknown>((value, key) => record(value)[key], row)
}

function list(value: unknown) {
  return (Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [])
    .flatMap((item: unknown) => typeof item === "string" && item.trim() ? [item.trim()] : [])
}

export function text(value: unknown): string {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number") return String(value)
  if (Array.isArray(value)) return list(value).join(", ")
  return typeof record(value)["#text"] === "string" ? text(record(value)["#text"]) : ""
}

function url(value: unknown) {
  const raw = text(value)
  try {
    const link = new URL(raw)
    if ((link.protocol === "http:" || link.protocol === "https:") && !link.username && !link.password) return raw
  } catch {
    return ""
  }
  return ""
}

function time(value: unknown) {
  let raw = text(value)
  if (!raw) return undefined
  const epoch = /^\d+$/.test(raw) ? Number(raw) : 0
  if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d$/.test(raw)) raw = raw.replace(" ", "T") + "Z"
  const date = new Date(epoch > 0 ? epoch < 1e12 ? epoch * 1000 : epoch : raw)
  return !Number.isFinite(date.getTime()) || date.getUTCFullYear() >= 10000 ? undefined
    : date.toISOString().replace(/\.(\d*?)0*Z$/, (_, digits: string) => digits ? "." + digits + "Z" : "Z")
}

function salary(row: VendorRecord, minKey?: string, maxKey?: string, currencyKey?: string, periodKey?: string, textKey?: string) {
  const amount = (key?: string) => {
    const number = Number(text(read(row, key)))
    if (number > 0 && number < 1e15) return number
  }
  const min = amount(minKey)
  const max = amount(maxKey)
  const label = text(read(row, textKey)) || undefined
  if (min !== undefined || max !== undefined || label) {
    return {
      min, max, currency: text(read(row, currencyKey)) || undefined,
      period: text(read(row, periodKey)) || undefined, text: label,
    }
  }
}

function workplace(value: unknown, remote: unknown = false, hybrid: unknown = false) {
  switch (text(value).toLowerCase()) {
    case "on-site": case "onsite": case "on_site": return "onsite"
    case "hybrid": return "hybrid"
    case "remote": return "remote"
    default: return hybrid === true ? "hybrid" : remote === true ? "remote" : undefined
  }
}

export function jsonRows(feed: Feed, raw: unknown): unknown[] {
  if (feed.source === "jsearch") {
    const response = record(raw)
    if (response.status !== "OK") throw new Error("JSearch returned an unsuccessful response")
    raw = response.data
  }
  const collection = feed.details === "hacker-news" ? undefined : fieldsFor(feed).collection
  const rows = collection ? record(raw)[collection] : raw
  if (!Array.isArray(rows)) throw new Error("Vendor response did not contain its jobs array")
  return rows
}

export function xmlRows(feed: Feed, raw: string): VendorRecord[] {
  if (/<!DOCTYPE/i.test(raw) || XMLValidator.validate(raw) !== true) throw new Error("Vendor response was not valid job feed XML")
  const parsed = record(new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, parseTagValue: false }).parse(raw))
  const parent = feed.format === "atom" ? parsed.feed : record(parsed.rss).channel
  if (!parent || typeof parent !== "object") throw new Error("Vendor response did not contain its feed root")
  const entries = record(parent)[feed.format === "atom" ? "entry" : "item"]
  return (Array.isArray(entries) ? entries : entries ? [entries] : []).map(record)
}

export function eligibleRow(feed: Feed, row: VendorRecord) {
  if (feed.source === "jsearch") return !text(row.job_country) || text(row.job_country).toUpperCase() === "ID"
  if (feed.source === "fungsi-id") return row.status === "open"
  if (feed.source === "ashby") return row.isListed !== false
  if (feed.source === "hacker-news") return row.type === "job" && row.dead !== true && row.deleted !== true
  if (feed.source === "smartrecruiters") return row.visibility === "PUBLIC" && row.active !== false
  if (feed.source === "awesome-jobs-vietnam" || feed.source === "taiwan-frontend-jobs") {
    if (row.pull_request != null || row.state === "closed") return false
    if (feed.source === "taiwan-frontend-jobs") {
      return !text(row.title).includes("求職") && !githubLabels(row).includes("求職")
    }
  }
  return true
}

function githubLabels(row: VendorRecord) {
  return Array.isArray(row.labels) ? row.labels.map((label) => text(record(label).name)).filter(Boolean) : []
}

export function postingIdentity(feed: Feed, row: VendorRecord) {
  const fields = fieldsFor(feed)
  const rawTitle = text(read(row, fields.title))
  const separator = feed.source === "we-work-remotely" ? rawTitle.indexOf(": ") : -1
  const title = (separator >= 0 ? rawTitle.slice(separator + 2) : rawTitle).trim().replace(/\s+/gu, " ")
  const companyHint = separator >= 0 ? rawTitle.slice(0, separator).trim() : undefined
  const sourceID = text(read(row, fields.id))
  let link = url(read(row, fields.url))
  if (feed.source === "jsearch" && !link) link = url(row.job_google_link)
  if (feed.source === "hacker-news" && sourceID) link = "https://news.ycombinator.com/item?id=" + sourceID
  if (feed.format === "atom") {
    const links = (Array.isArray(row.link) ? row.link : [row.link]).map(record)
    const alternate = links.find((item) => !item["@_rel"] || item["@_rel"] === "alternate")
    link = url(alternate?.["@_href"])
  }
  if (!title || !link) return null
  const source_id = sourceID || link
  const id = [feed.source, feed.board?.toLowerCase(), source_id].filter(Boolean).join(":")
  return { id, title, source_id, url: link, companyHint }
}

function descriptions(parts: string[]) {
  const parsed = parts.map(parseDescription)
  const evidence = parsed.map((part) => part.blocks).filter((part) => part.trim())
  const description = evidence.map((part) => normalizeDescriptionText(part)).join("\n\n")
  const formatted = parsed.some((part) => part.formatted !== undefined)
    ? parsed.map((part) => normalizeDescriptionText(part.formatted ?? part.blocks, true)).filter(Boolean).join("\n\n")
    : undefined
  return { description, formatted, blocks: evidence.join("\n"), headings: parsed.flatMap((part) => part.headings) }
}

export function normalize(feed: Feed, row: VendorRecord, identity: NonNullable<ReturnType<typeof postingIdentity>>, defaults: VendorRecord) {
  const fields = fieldsFor(feed)
  const { companyHint, ...base } = identity
  const raw = text(read(row, fields.description))
  let content = fields.plain && !hasDescriptionMarkup(raw)
    ? { description: raw, formatted: undefined, blocks: raw, headings: [] }
    : descriptions([text(row.encoded) || raw])
  if (feed.source === "jsearch") {
    // Some JSearch responses supply lists missing from the plain description.
    // Keep section boundaries in the saved text so backfills see them too.
    const highlights = record(row.job_highlights)
    for (const label of ["Responsibilities", "Qualifications", "Benefits"]) {
      const items = highlights[label]
      if (!Array.isArray(items)) continue
      const lines = [...new Set(items.map(text).filter(line => line && !raw.includes(line)))]
      if (!lines.length) continue
      const section = [label, ...lines].join("\n")
      const append = (value: string) => [value, section].filter(Boolean).join("\n\n")
      content = {
        description: append(content.description), blocks: append(content.blocks),
        formatted: content.formatted && append(content.formatted),
        headings: [...content.headings, { text: label, level: 2 }],
      }
    }
  } else if (feed.source === "smartrecruiters") {
    const qualifications = text(read(row, "jobAd.sections.qualifications.text"))
    const additional = text(read(row, "jobAd.sections.additionalInformation.text"))
    content = descriptions([
      text(read(row, "jobAd.sections.jobDescription.text")),
      qualifications && "<h2>Qualifications</h2>" + qualifications,
      additional && "<h2>Additional information</h2>" + additional,
    ])
  } else if (feed.source === "recruitee") {
    const requirements = text(row.requirements)
    content = descriptions([raw, requirements && "<h2>Requirements</h2>" + requirements])
  } else if (feed.source === "lever" && Array.isArray(row.lists)) {
    const extra = row.lists.map(record).flatMap((section) => {
      const content = descriptions([text(section.content)])
      const title = text(section.text)
      if (!content.description) return []
      return [{
        description: [title, content.description].filter(Boolean).join("\n"),
        formatted: content.formatted ? [title, content.formatted].filter(Boolean).join("\n") : undefined,
        blocks: [title, content.blocks].filter(Boolean).join("\n"),
        headings: title ? [{ text: title.replace(/\s+/gu, " "), level: 2 }, ...content.headings] : content.headings,
      }]
    })
    content = {
      description: [content.description, ...extra.map((part) => part.description)].filter(Boolean).join("\n\n"),
      formatted: content.formatted || extra.some((part) => part.formatted)
        ? [content.formatted ?? content.description, ...extra.map((part) => part.formatted ?? part.description)].filter(Boolean).join("\n\n")
        : undefined,
      blocks: [content.blocks, ...extra.map((part) => part.blocks)].filter(Boolean).join("\n"),
      headings: [...content.headings, ...extra.flatMap((part) => part.headings)],
    }
  }

  let company = companyHint || text(read(row, fields.company))
  let location = text(read(row, fields.location))
  let workplaceType = remoteSources.has(feed.source) ? "remote" : undefined
  let eligibleCountries: string[] = []
  let tags = list(read(row, fields.tags))
  let compensation: Posting["salary"]
  switch (feed.source) {
    case "jooble":
      if (!/\bindonesia\b/i.test(location)) location = [location, "Indonesia"].filter(Boolean).join(", ")
      compensation = salary(row, undefined, undefined, undefined, undefined, "salary")
      break
    case "jsearch":
      location ||= [row.job_city, row.job_state].map(text).filter(Boolean).join(", ")
      if (text(row.job_country).toUpperCase() === "ID" && !/\bindonesia\b/i.test(location)) {
        location = [location, "Indonesia"].filter(Boolean).join(", ")
      }
      workplaceType = workplace(undefined, row.job_is_remote)
      compensation = salary(row, "job_min_salary", "job_max_salary", undefined, "job_salary_period",
        text(row.job_salary_string) ? "job_salary_string" : "job_salary")
      break
    case "fungsi-id":
      location = [row.city, row.province, "Indonesia"].map(text).filter(Boolean).join(", ")
      workplaceType = workplace(undefined, row.remote)
      compensation = salary(row, undefined, undefined, undefined, undefined, "salary")
      break
    case "jobicy": compensation = salary(row, "salaryMin", "salaryMax", "salaryCurrency", "salaryPeriod"); break
    case "himalayas":
      eligibleCountries = list(row.locationRestrictions)
      location = eligibleCountries.join(", ") || "Worldwide"
      compensation = salary(row, "minSalary", "maxSalary", "currency", "salaryPeriod")
      break
    case "remotive": compensation = salary(row, undefined, undefined, undefined, undefined, "salary"); break
    case "remote-ok": compensation = salary(row, "salary_min", "salary_max"); break
    case "arbeitnow": workplaceType = workplace(undefined, row.remote); break
    case "lever":
      company = feed.board ?? company
      workplaceType = workplace(row.workplaceType)
      compensation = salary(row, "salaryRange.min", "salaryRange.max", "salaryRange.currency", "salaryRange.interval")
      break
    case "ashby":
      company = feed.board ?? company
      workplaceType = workplace(row.workplaceType, row.isRemote)
      if (row.shouldDisplayCompensationOnJobPostings === true) {
        compensation = salary(row, undefined, undefined, undefined, undefined, "compensation.compensationTierSummary")
      }
      break
    case "smartrecruiters": workplaceType = workplace(undefined, read(row, "location.remote"), read(row, "location.hybrid")); break
    case "recruitee":
      workplaceType = workplace(undefined, row.remote, row.hybrid) ?? (row.on_site === true ? "onsite" : undefined)
      compensation = salary(row, "salary.min", "salary.max", "salary.currency", "salary.period")
      break
    case "workable":
      company = text(defaults.name)
      workplaceType = workplace(undefined, row.telecommuting)
      location = [row.city, row.state, row.country].map(text).filter(Boolean).join(", ")
      break
    case "awesome-jobs-vietnam": case "taiwan-frontend-jobs": tags = githubLabels(row); break
  }

  const structuredText = text(record(row.experienceRequirements).monthsOfExperience)
  const structuredValue = structuredText === "" ? NaN : Number(structuredText)
  const structured = text(row.experienceRequirements).toLowerCase() === "no requirements" ? 0
    : structuredValue >= 0 && structuredValue <= 1200 ? Math.ceil(structuredValue) : undefined
  const posting: Posting = {
    ...base, source: feed.source, board: feed.board, company: company || undefined,
    company_industry: text(row.company_industry) || text(row.employer_industry) || text(read(row, "company.industry")) || undefined,
    company_description: text(row.company_description) || text(row.employer_description)
      || text(read(row, "jobAd.sections.companyDescription.text")) || undefined,
    location: location || undefined, workplace_type: workplaceType,
    employment_type: text(read(row, fields.employment)) || undefined,
    description: content.description || undefined, apply_url: url(read(row, fields.apply)) || undefined,
    description_headings: content.headings.length ? content.headings : undefined,
    description_formatted: content.formatted,
    published_at: time(read(row, fields.published)), updated_at: time(read(row, fields.updated)),
    expires_at: time(read(row, fields.expires)),
    eligible_countries: eligibleCountries.length ? eligibleCountries : undefined,
    tags: tags.length ? tags : undefined, salary: compensation,
    experience: extractExperience(identity.title, content.blocks, structured),
  }
  return { posting, blocks: content.blocks }
}

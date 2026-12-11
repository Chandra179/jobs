import { descriptionBlocks } from "./description.ts"
import { extractExperience } from "./experience.ts"
import type { Feed, Posting } from "./types.ts"

export type VendorRecord = Record<string, unknown>
function record(value: unknown): VendorRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as VendorRecord : {}
}

function list(value: unknown) {
  return (Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [])
    .flatMap((item: unknown) => typeof item === "string" && item.trim() ? [item.trim()] : [])
}

function text(value: unknown) {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number") return String(value)
  if (Array.isArray(value)) return list(value).join(", ")
  return ""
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

function salary(row: VendorRecord) {
  const amount = (value: unknown) => {
    const number = Number(text(value))
    if (number > 0 && number < 1e15) return number
  }
  const min = amount(row.minSalary)
  const max = amount(row.maxSalary)
  if (min !== undefined || max !== undefined) {
    return { min, max, currency: text(row.currency) || undefined, period: text(row.salaryPeriod) || undefined }
  }
}

export function vendorRows(raw: unknown) {
  const rows = record(raw).jobs
  if (!Array.isArray(rows)) throw new Error("Vendor response did not contain a jobs array")
  return rows.map(record)
}

export function postingIdentity(feed: Feed, row: VendorRecord) {
  const stripe = feed.source === "greenhouse"
  const link = url(stripe ? row.absolute_url : row.applicationLink)
  const title = text(row.title).replace(/\s+/gu, " ")
  if (!title || !link) return null
  const source_id = text(stripe ? row.id : row.guid) || link
  const id = [feed.source, feed.board, source_id].filter(Boolean).join(":")
  return { id, title, source_id, url: link }
}

export function normalize(feed: Feed, row: VendorRecord, identity: NonNullable<ReturnType<typeof postingIdentity>>) {
  const stripe = feed.source === "greenhouse"
  const blocks = descriptionBlocks(text(stripe ? row.content : row.description))
  const restrictions = stripe ? [] : list(row.locationRestrictions)
  const tags = stripe ? [] : list(row.categories)
  const structuredText = text(record(row.experienceRequirements).monthsOfExperience)
  const structuredValue = structuredText === "" ? NaN : Number(structuredText)
  const structured = text(row.experienceRequirements).toLowerCase() === "no requirements" ? 0
    : structuredValue >= 0 && structuredValue <= 1200 ? Math.ceil(structuredValue) : undefined
  const posting: Posting = {
    ...identity,
    source: feed.source,
    board: feed.board,
    company: text(stripe ? row.company_name : row.companyName) || undefined,
    location: stripe ? text(record(row.location).name) || undefined : restrictions.join(", ") || "Worldwide",
    workplace_type: stripe ? undefined : "remote",
    employment_type: stripe ? undefined : text(row.employmentType) || undefined,
    description: blocks.trim().replace(/\s+/gu, " ") || undefined,
    apply_url: stripe ? undefined : identity.url,
    published_at: time(stripe ? row.first_published : row.pubDate),
    expires_at: time(stripe ? row.application_deadline : row.expiryDate),
    eligible_countries: restrictions.length ? restrictions : undefined,
    tags: tags.length ? tags : undefined,
    salary: stripe ? undefined : salary(row),
    experience: extractExperience(identity.title, blocks, structured),
  }
  return { posting, blocks }
}

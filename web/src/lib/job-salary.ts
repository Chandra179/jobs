import type { Job } from "../api/jobs"
import { descriptionBlocks, hasDescriptionMarkup } from "../../shared/description-markup.ts"

const amountFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 })
const periods: Record<string, string> = {
  hour: "hour", hourly: "hour", week: "week", weekly: "week", fortnightly: "fortnight",
  month: "month", monthly: "month", year: "year", yearly: "year", annual: "year",
  annually: "year", annum: "year",
}

const noPay = /^(?:(?:salary|pay|compensation)\s*[:：]?\s+)?(?:[-–—]+|n\/?a|none|unknown|undisclosed|unavailable|unpaid(?:\s+role)?|not\s+(?:available|specified|listed|provided|disclosed|applicable)|no\s+(?:pay|salary|compensation)(?:\s+(?:listed|provided|disclosed))?|volunteer(?:\s+only)?|competitive(?:\s+(?:pay|salary|compensation))?)[\s.!]*$/iu
const negotiable = /^(?:negotiable|open to negotiat(?:e|ion)|面議|面议|thỏa thuận)[.!]?$/iu
const payLabel = /^(?:(?:base\s+)?salary(?:\s+(?:range|expectation))?|(?:base\s+)?pay(?:\s+range)?|compensation(?:\s+range)?|薪[資资水](?:範圍|范围|待遇)?|薪酬|年薪|月薪|時薪|lương|mức lương|gaji)(?<period>\s*\([^)]{1,25}\))?(?:\s*[:：]\s*|\s+[–—-]\s+|\s+is\s+|$)/iu
const currency = String.raw`(?:US\$|NT\$|CA\$|AU\$|HK\$|S\$|R\$|[$€£¥₫₹₩]|USD|TWD|NTD|VND|IDR|Rp|EUR|GBP|CAD|AUD|NZD|SGD|HKD|JPY|CHF|INR|KRW|PLN|BRL)`
const amount = String.raw`(?:${currency}\s*)?\d+(?:[.,]\d+| \d{3}\b)*(?:\s*(?:[kmw]|tr|triệu|juta|萬|万|元))?(?:\s*${currency})?`
const interval = String.raw`(?:\s*(?:/\s*|(?:per|a)\s+)(?:h(?:ou)?r|day|w(?:ee)?k|mo(?:nth)?|y(?:ea)?r|annum|年|月|小時)|\s+(?:hourly|weekly|monthly|annually|yearly))`
const quotedAmount = new RegExp(
  String.raw`^(?:(?:up\s*to|from|starting\s+at|at\s+least)\s+)?${amount}(?:\s*(?:[–—~−-]|\bto\b)\s*${amount})?\s*\+?(?:\s+(?:gross|net))?(?:${interval})?(?:\s+(?:gross|net))?\.?$`,
  "iu",
)
const titleAmountMarker = new RegExp(currency + String.raw`|\d\s*(?:tr|triệu|juta|萬|万|元)\b`, "iu")
const zeroAmount = new RegExp(String.raw`^(?:${currency}\s*)?0+(?:[.,]0+)?(?:\s*${currency})?(?:${interval})?$`, "iu")

function cleanPayText(text: string) {
  return text.normalize("NFKC").replace(/^\s*(?:[#*•▪■●]+\s*|[–-]\s+|[💰💸]\s*)*/u, "")
    .replace(/[*_]+/gu, "").replace(/【([^】]+)】/gu, "$1").trim()
}

function quotedPay(text: string) {
  if (negotiable.test(text)) return text
  return text.length <= 160 && /[1-9]/u.test(text) && quotedAmount.test(text) ? text.replace(/\.$/u, "") : undefined
}

function descriptionPay(description: string) {
  const plain = hasDescriptionMarkup(description) ? descriptionBlocks(description) : description
  const lines = plain.split(/\r\n?|\n/u).map(cleanPayText).filter(Boolean)
  const quotes = new Set<string>()
  for (const [index, line] of lines.entries()) {
    const label = payLabel.exec(line)
    if (!label) continue
    const value = quotedPay(line.slice(label[0].length) || lines[index + 1] || "")
    if (value) {
      const period = label.groups?.period?.trim()
      quotes.add(period ? value + " " + period : value)
    }
  }
  // Several labeled amounts can describe different locations or roles.
  return quotes.size === 1 ? quotes.values().next().value : undefined
}

export type JobPay = { value: string; note: string }

export function jobPay(job: Pick<Job, "salary" | "title" | "description" | "description_formatted">): JobPay | undefined {
  const text = job.salary?.text?.trim()
  if (text && !noPay.test(text) && !zeroAmount.test(text)) {
    return { value: text, note: "From the source salary field" }
  }

  const min = job.salary?.min
  const max = job.salary?.max
  const lower = typeof min === "number" && Number.isFinite(min) && min > 0 ? amountFormat.format(min) : ""
  const upper = typeof max === "number" && Number.isFinite(max) && max > 0 ? amountFormat.format(max) : ""
  if (lower || upper) {
    const code = job.salary?.currency?.trim()
    const range = lower && upper ? (min === max ? lower : lower + "–" + upper) : lower || upper
    const bound = lower && upper ? "" : lower ? "From " : "Up to "
    const period = job.salary?.period?.trim().toLowerCase().replace(/^per[ -]+/u, "")
    const unit = period && Object.hasOwn(periods, period) ? periods[period] : period
    const value = bound + [code, range].filter(Boolean).join(" ")
    return { value: unit ? value + " / " + unit : value, note: "From the source salary field" }
  }

  const description = descriptionPay(job.description_formatted || job.description || "")
  if (description) return { value: description, note: "From the job description" }

  const title = /^\s*\[([^\]]+)\]/u.exec(job.title)?.[1]?.trim()
  const value = title && titleAmountMarker.test(title) ? quotedPay(title) : undefined
  if (value) return { value, note: "From the job title" }
}

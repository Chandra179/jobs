import { hasDescriptionMarkup, normalizeDescriptionText, parseDescription } from "../../shared/description-markup.ts"
import type { Job } from "../api/jobs"

const responsibilities = /^(?:(?:key|main|primary) )?(?:(?:roles and )?responsibilities|duties)$|^what you(?:['’]ll| will) do$/iu
const descriptionSections = /^(?:about (?:the role|the job|us|the company)|(?:minimum |preferred |required )?qualifications|(?:minimum |preferred |required )?requirements|(?:required |preferred )?skills|what (?:you bring|we offer|we(?:['’]re| are) looking for)|(?:compensation and )?benefits|compensation|how to apply)$/iu
const titleWords = /^(?:\p{Lu}[\p{L}\p{N}&'’-]*|and|or|of|for|in|on|to|the|&)(?: (?:\p{Lu}[\p{L}\p{N}&'’-]*|and|or|of|for|in|on|to|the|&)){0,7}$/u

export type DescriptionList = {
  kind: "ul" | "ol"
  items: { text: string; number?: number; lists: DescriptionList[] }[]
}

function listMarker(line = "", formatted = false) {
  const match = /^([ \t]*)([•●▪*–-]|[+-]?\d+[.)])[ \t]+(\S.*)$/u.exec(line)
  if (!match) return undefined
  const [, offset, marker, text] = match
  const number = /[.)]$/.test(marker) ? Number(marker.slice(0, -1)) : undefined
  if (number !== undefined && (!Number.isSafeInteger(number) || (!formatted && (number < 0 || number > 999)))) return undefined
  return { indent: Math.min(16, offset.replace(/\t/g, "  ").length), number, text, marker }
}

function readList(lines: string[], start: number, first: NonNullable<ReturnType<typeof listMarker>>, formatted: boolean) {
  const list: DescriptionList = { kind: first.number === undefined ? "ul" : "ol", items: [] }
  let end = start
  let marker: ReturnType<typeof listMarker> = first
  while (marker && marker.indent >= first.indent) {
    const last = list.items.at(-1)
    if (last && marker.indent > first.indent) {
      const child = readList(lines, end, marker, formatted)
      last.lists.push(child.list)
      end = child.end
    } else {
      if ((marker.number === undefined) !== (list.kind === "ul")) break
      const item = { text: marker.text, number: marker.number, lists: [] }
      list.items.push(item)
      end++
      while (/^[ \t]+\S/u.test(lines[end] ?? "") && !listMarker(lines[end], formatted)) {
        item.text += "\n" + lines[end].trim()
        end++
      }
    }
    marker = listMarker(lines[end], formatted)
    if (!marker && lines[end]?.trim() === "") {
      marker = listMarker(lines[end + 1], formatted)
      if (marker) end++
    }
  }
  return { list, end }
}

export function jobDescriptionBlocks(description: string, sourceHeadings: Job["description_headings"] = [], formatted = false) {
  if (hasDescriptionMarkup(description)) {
    const parsed = parseDescription(description)
    description = normalizeDescriptionText(parsed.formatted ?? parsed.blocks, true)
    sourceHeadings = [...sourceHeadings, ...parsed.headings]
    formatted = formatted || parsed.formatted !== undefined
  }

  const blocks: ({ kind: "p" | "h4" | "h5"; text: string } | DescriptionList)[] = []
  const headings = new Map(sourceHeadings.map(({ text, level }) => [text, level]))
  const firstLevel = Math.min(...headings.values())
  const lines = description.trimEnd().split(/\r\n?|\n/u)
  let paragraph: string[] = []
  let hasSection = false
  let inResponsibilities = false

  function finishParagraph() {
    if (paragraph.length) blocks.push({ kind: "p", text: paragraph.join("\n") })
    paragraph = []
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const text = line.trim()
    if (!text) {
      finishParagraph()
      continue
    }

    const marker = listMarker(line, formatted)
    if (marker) {
      const { list, end } = readList(lines, index, marker, formatted)
      if (formatted || /[•●▪]/u.test(marker.marker) || list.items.length > 1 || list.items[0].lists.length) {
        finishParagraph()
        blocks.push(list)
        index = end - 1
        continue
      }
    }

    const label = text.replace(/:$/, "")
    const isResponsibilities = responsibilities.test(label)
    const sourceLevel = headings.get(text.replace(/\s+/gu, " "))
    const isSection = isResponsibilities || descriptionSections.test(label)
    const isSourceSubheading = sourceLevel !== undefined && sourceLevel > firstLevel
    const isPlainSubheading = !headings.size && inResponsibilities && titleWords.test(label)
      && !lines[index - 1]?.trim() && index < lines.length - 1

    if (sourceLevel !== undefined || isSection || isPlainSubheading) {
      finishParagraph()
      const kind = hasSection && !isSection && (isSourceSubheading || isPlainSubheading) ? "h5" : "h4"
      if (kind === "h4") inResponsibilities = isResponsibilities
      hasSection = true
      blocks.push({ kind, text })
    } else {
      paragraph.push(line)
    }
  }

  finishParagraph()
  return blocks
}

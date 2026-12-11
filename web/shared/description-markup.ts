import { Parser } from "htmlparser2"
import { decodeHTML } from "entities"

const blockTags = new Set("br p div section article li td th tr h1 h2 h3 h4 h5 h6".split(" "))
const hiddenTags = new Set(["script", "style", "template"])
const encodedBlock = /&(?:amp(?:;|&semi;))*(?:lt|#0*60|#x0*3c)(?:;|&semi;)(?:article|blockquote|br|div|h[1-6]|li|ol|p|section|table|ul)(?=[\s/&>])/iu
const rawBlock = /<\/(?:article|blockquote|div|h[1-6]|li|ol|p|section|table|ul)\s*>|<br\s*\/?>/iu

export function hasDescriptionMarkup(text: string) {
  return rawBlock.test(text) || encodedBlock.test(text)
}

export function normalizeDescriptionText(text: string, preserveIndent = false) {
  return text.split(/\r\n?|\n/u).map((line) => {
    const indent = preserveIndent ? /^([ ]*)(?=• |[+-]?\d+\. )/u.exec(line)?.[1] ?? "" : ""
    return indent + line.trim().replace(/\s+/gu, " ")
  }).join("\n").replace(/\n{3,}/gu, "\n\n").trim()
}

export function descriptionBlocks(markup: string) {
  return parseDescription(markup).blocks
}

export function parseDescription(markup: string) {
  // Feeds can wrap escaped HTML in real markup or encode it more than once.
  // Keep escaped examples inside preformatted code as literal text.
  for (let layer = 0; layer < 3 && encodedBlock.test(markup) && !/<(?:code|pre)\b/iu.test(markup); layer++) {
    markup = decodeHTML(markup)
  }
  const blocks: string[] = []
  const formatted: string[] = []
  const headings: { text: string; level: number }[] = []
  const lists: { tag: string; number?: number; marker?: string; inItem?: boolean }[] = []
  let hasLists = false
  let heading: { tag: string; text: string } | undefined
  let hidden = 0
  const parser = new Parser({
    onopentag(name, attributes) {
      if (hiddenTags.has(name)) hidden++
      if (hidden !== 0) return
      if (blockTags.has(name)) {
        blocks.push("\n")
        formatted.push(name !== "li" && lists.at(-1)?.inItem ? " " : "\n")
      }
      if (/^h[1-6]$/.test(name)) heading = { tag: name, text: "" }
      if (name === "ol" || name === "ul") {
        const start = Number.parseInt(attributes.start ?? "", 10)
        lists.push({ tag: name, number: name === "ol" ? (Number.isSafeInteger(start) ? start : 1) : undefined })
        formatted.push("\n")
      }
      const list = lists.at(-1)
      if (name === "li" && list) {
        list.inItem = true
        if (list.number === undefined) {
          list.marker = "•"
        } else {
          const value = Number.parseInt(attributes.value ?? "", 10)
          if (Number.isSafeInteger(value)) list.number = value
          list.marker = list.number + "."
          list.number++
        }
      }
    },
    onclosetag(name, implied) {
      if (hiddenTags.has(name)) hidden--
      if (hidden !== 0) return
      if (blockTags.has(name)) {
        if (!implied) blocks.push("\n")
        formatted.push(name !== "li" && lists.at(-1)?.inItem ? " " : "\n")
      }
      const list = lists.at(-1)
      if (list && list.tag === name) {
        lists.pop()
        formatted.push("\n")
      }
      if (name === "li" && list) {
        list.marker = undefined
        list.inItem = false
      }
      if (heading?.tag === name) {
        const text = heading.text.trim().replace(/\s+/gu, " ")
        if (text) headings.push({ text, level: Number(name[1]) })
        heading = undefined
      }
    },
    ontext(text) {
      if (hidden !== 0) return
      blocks.push(text)
      if (heading) heading.text += text
      const list = lists.at(-1)
      if (list?.marker && text.trim()) {
        formatted.push("\n", "  ".repeat(Math.min(lists.length - 1, 8)), list.marker, " ", text.trimStart().replace(/\s+/gu, " "))
        list.marker = undefined
        hasLists = true
      } else {
        formatted.push(list?.inItem ? text.replace(/\s+/gu, " ") : text)
      }
    },
  })
  parser.end(markup)
  return { blocks: blocks.join(""), formatted: hasLists ? formatted.join("") : undefined, headings }
}

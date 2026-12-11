import { Parser } from "htmlparser2"
import { decodeHTML } from "entities"

const blockTags = new Set("br p div section article li td th tr h1 h2 h3 h4 h5 h6".split(" "))
const hiddenTags = new Set(["script", "style", "template"])

export function descriptionBlocks(markup: string) {
  return parseDescription(markup).blocks
}

export function parseDescription(markup: string) {
  if (!markup.includes("<") && markup.includes("&lt;")) markup = decodeHTML(markup)
  const blocks: string[] = []
  const headings: { text: string; level: number }[] = []
  let heading: { tag: string; text: string } | undefined
  let hidden = 0
  const parser = new Parser({
    onopentag(name) {
      if (hiddenTags.has(name)) hidden++
      if (hidden === 0 && blockTags.has(name)) blocks.push("\n")
      if (hidden === 0 && /^h[1-6]$/.test(name)) heading = { tag: name, text: "" }
    },
    onclosetag(name, implied) {
      if (hiddenTags.has(name)) hidden--
      if (!implied && hidden === 0 && blockTags.has(name)) blocks.push("\n")
      if (hidden === 0 && heading?.tag === name) {
        const text = heading.text.trim().replace(/\s+/gu, " ")
        if (text) headings.push({ text, level: Number(name[1]) })
        heading = undefined
      }
    },
    ontext(text) {
      if (hidden !== 0) return
      blocks.push(text)
      if (heading) heading.text += text
    },
  })
  parser.end(markup)
  return { blocks: blocks.join(""), headings }
}

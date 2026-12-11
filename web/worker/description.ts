import { Parser } from "htmlparser2"
import { decodeHTML } from "entities"

const blockTags = new Set("br p div section article li td th tr h1 h2 h3 h4 h5 h6".split(" "))
const hiddenTags = new Set(["script", "style", "template"])

export function descriptionBlocks(markup: string) {
  if (!markup) return ""
  if (!markup.includes("<") && markup.includes("&lt;")) markup = decodeHTML(markup)
  const blocks: string[] = []
  let hidden = 0
  const parser = new Parser({
    onopentag(name) {
      if (hiddenTags.has(name)) hidden++
      if (hidden === 0 && blockTags.has(name)) blocks.push("\n")
    },
    onclosetag(name, implied) {
      if (hiddenTags.has(name)) hidden--
      if (!implied && hidden === 0 && blockTags.has(name)) blocks.push("\n")
    },
    ontext(text) {
      if (hidden === 0) blocks.push(text)
    },
  })
  parser.end(markup)
  return blocks.join("")
}

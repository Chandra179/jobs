import type { Job } from "@/api/jobs"

const responsibilities = /^(?:(?:key|main|primary) )?(?:(?:roles and )?responsibilities|duties)$|^what you(?:['’]ll| will) do$/iu
const descriptionSections = /^(?:about (?:the role|the job|us|the company)|(?:minimum |preferred |required )?qualifications|(?:minimum |preferred |required )?requirements|(?:required |preferred )?skills|what (?:you bring|we offer|we(?:['’]re| are) looking for)|(?:compensation and )?benefits|compensation|how to apply)$/iu
const titleWords = /^(?:\p{Lu}[\p{L}\p{N}&'’-]*|and|or|of|for|in|on|to|the|&)(?: (?:\p{Lu}[\p{L}\p{N}&'’-]*|and|or|of|for|in|on|to|the|&)){0,7}$/u

export function jobDescriptionBlocks(description: string, sourceHeadings: Job["description_headings"] = []) {
  const blocks: { kind: "p" | "h4" | "h5"; text: string }[] = []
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

  for (const [index, line] of lines.entries()) {
    const text = line.trim()
    if (!text) {
      finishParagraph()
      continue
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

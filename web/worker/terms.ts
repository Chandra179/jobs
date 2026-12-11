export function searchTokens(value: string): string[] {
  const words = value.toLowerCase().match(/\.net(?![\p{L}\p{N}\p{M}])|[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:\+\+|#)?/gu) ?? []
  const result: string[] = []
  for (let i = 0; i < words.length; i++) {
    const term = words[i]
    if (term === "swe") result.push("software", "engineer")
    else if (term === "golang") result.push("go")
    else if (term === "dotnet") result.push(".net")
    else if (term === "full" && words[i + 1] === "stack") {
      result.push("fullstack")
      i++
    } else if (term === "go" && words[i + 1] === "to" && words[i + 2] === "market") {
      result.push("go-to-market")
      i += 2
    } else result.push(term)
  }
  return result
}

// Encode punctuation and non-ASCII terms so FTS5 preserves the same whole-word
// distinctions as the Go search, including C, C++ and C#.
export function indexToken(term: string): string {
  if (/^[a-z0-9]+$/.test(term) && !term.startsWith("z0")) return term
  return "z0" + Array.from(term, (letter) => letter.codePointAt(0)?.toString(16)).join("z")
}

export function indexTerms(text: string): string {
  return searchTokens(text).map(indexToken).join(" ")
}

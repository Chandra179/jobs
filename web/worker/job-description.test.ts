import assert from "node:assert/strict"
import { test } from "node:test"
import { encodeHTML } from "entities"

import { jobDescriptionBlocks } from "../src/lib/job-description.ts"
import type { Feed } from "./feeds.ts"
import { normalize, postingIdentity } from "./vendors.ts"

test("preserves source headings, bullets, and numbered lists through normalization", () => {
  const feed: Feed = { source: "greenhouse", board: "test", url: "https://example.com/jobs" }
  const row = {
    id: 1,
    title: "Design manager",
    absolute_url: "https://example.com/jobs/1",
    content: "<p>Lead the team.</p><h2>Responsibilities</h2><h3>Launches</h3>"
      + "<ul><li><p>Plan <strong>launches</strong>.</p><ul><li>Set milestones.</li></ul></li><li>Coach peers.</li></ul>"
      + "<h2>How to apply</h2><ol start='3'><li>Share your portfolio.</li><li value='7'>Book time to meet.</li></ol>",
  }
  const identity = postingIdentity(feed, row)
  assert.ok(identity)
  const { posting } = normalize(feed, row, identity, {})
  assert.ok(posting.description_formatted)
  assert.doesNotMatch(posting.description ?? "", /•|3\. Share/)
  const blocks = jobDescriptionBlocks(posting.description_formatted, posting.description_headings, true)
  assert.deepEqual(blocks.map(({ kind }) => kind), ["p", "h4", "h5", "ul", "h4", "ol"])

  const bullets = blocks[3]
  const numbered = blocks[5]
  assert.ok(bullets.kind === "ul" && numbered.kind === "ol")
  assert.deepEqual(bullets.items.map(({ text }) => text), ["Plan launches.", "Coach peers."])
  assert.equal(bullets.items[0].lists[0].items[0].text, "Set milestones.")
  assert.deepEqual(numbered.items.map(({ number }) => number), [3, 7])
})

test("recognizes explicit lists in older text while leaving standalone prose intact", () => {
  const description = "2026. A year of growth.\n\n- This standalone sentence is prose.\n\nResponsibilities\n\n"
    + "Campaign Leadership\n\n- Plan campaigns.\n- Coordinate with teams.\n\nHow to apply\n\n1) Send a résumé.\n2) Share samples."
  const blocks = jobDescriptionBlocks(description)
  assert.deepEqual(blocks.map(({ kind }) => kind), ["p", "p", "h4", "h5", "ul", "h4", "ol"])
  assert.deepEqual(blocks[1], { kind: "p", text: "- This standalone sentence is prose." })
})

test("unwraps descriptions with multiple escaping layers or a mix of escaped and raw markup", () => {
  const html = '<div class="content-intro"><p>About our team&nbsp;<a href="https://example.com">Learn more</a>.</p></div>'
    + "<h2>Responsibilities</h2><ul><li>Coordinate launches.</li></ul><script>Internal markup</script>"
  const feed: Feed = { source: "greenhouse", board: "test", url: "https://example.com/jobs" }
  for (const content of [encodeHTML(encodeHTML(html)), "<div>" + encodeHTML(html) + "</div>"]) {
    const row = { id: 1, title: "Program manager", absolute_url: "https://example.com/jobs/1", content }
    const identity = postingIdentity(feed, row)
    assert.ok(identity)
    const { posting } = normalize(feed, row, identity, {})
    assert.doesNotMatch(posting.description ?? "", /<|&lt;|Internal markup/)
    assert.deepEqual(jobDescriptionBlocks(content), [
      { kind: "p", text: "About our team Learn more." },
      { kind: "h4", text: "Responsibilities" },
      { kind: "ul", items: [{ text: "Coordinate launches.", number: undefined, lists: [] }] },
    ])
    assert.deepEqual(jobDescriptionBlocks(posting.description_formatted ?? "", posting.description_headings, true), jobDescriptionBlocks(content))
  }
  assert.deepEqual(jobDescriptionBlocks("Work with datasets < 10 GB."), [{ kind: "p", text: "Work with datasets < 10 GB." }])
})

import assert from "node:assert/strict"
import { test } from "node:test"

import { responsibilityCandidates } from "./responsibility-sections.ts"
import { observe } from "./signals.ts"
import type { Posting } from "./types.ts"

const posting: Posting = {
  id: "greenhouse:stripe:1", source: "greenhouse", source_id: "1",
  title: "Software Engineer", url: "https://example.com/job/1",
}

test("classifies headings and excludes requirements, skills, company copy, and benefits", () => {
  const text = [
    "About the job", "We hire people to build a strong culture.", "Build APIs with PostgreSQL.",
    "What will you do?", "Mentor engineers.", "You will need a working knowledge of our services.",
    "What success looks like", "Improve service reliability.",
    "What you need to have", "You will collaborate with designers.",
    "Technical skills", "Build internal applications with Java.",
    "Nice to have", "You will coach engineering colleagues.",
    "About us", "You will design services.",
    "What we offer", "You will work with cross-functional teams.",
  ].join("\n")
  assert.deepEqual([...responsibilityCandidates(text)], [
    "Mentor engineers.", "Build APIs with PostgreSQL.", "Improve service reliability.",
  ])
  assert.deepEqual(observe(posting, text)?.responsibilities, {
    "mentor-and-lead-engineers": "Mentor engineers.",
    "build-and-operate-services": "Build APIs with PostgreSQL.",
    "improve-reliability": "Improve service reliability.",
  })
  assert.deepEqual(observe(posting, text)?.skills, ["java", "postgresql"])
})

test("prefers explicit duty excerpts and recognizes flattened section labels", () => {
  const text = "About the role: Build services for product teams. Key Responsibilities Design APIs. " +
    "Job Requirements: experience building services. What We Offer: You will work with product teams."
  assert.deepEqual(observe(posting, text)?.responsibilities, {
    "build-and-operate-services": "Design APIs",
  })
})

test("uses eligible unlabelled action clauses without treating pitch or requirements as duties", () => {
  const text = "We build scalable services. You will design APIs. Qualifications\nYou will mentor engineers."
  assert.deepEqual(observe(posting, text)?.responsibilities, {
    "build-and-operate-services": "You will design APIs",
  })
})

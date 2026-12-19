import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import { analysisVersion, extractJobAnalysis } from "../shared/job-analysis-extractor.ts"
import { extractExperience } from "./experience.ts"
import { observe } from "./signals.ts"
import type { Posting } from "./types.ts"

const posting: Posting = {
  id: "greenhouse:stripe:1", source: "greenhouse", source_id: "1",
  title: "Software Engineer", url: "https://example.com/job/1",
}

test("extracts the same source quotes as Go for mixed and multilingual postings", () => {
  const examples = JSON.parse(readFileSync(new URL("../../server/internal/jobanalysis/examples.json", import.meta.url), "utf8"))
  for (const { name, text, ...quotes } of examples) {
    assert.deepEqual(extractJobAnalysis(text), { version: analysisVersion, ...quotes }, name)
  }
  const frontend = { ...posting, title: "Frontend Developer" }
  assert.deepEqual(observe(frontend, "Key Contributions\nBuild internal applications.").responsibilities, {
    "build-and-operate-services": "Build internal applications.",
  })
})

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
  assert.deepEqual(extractJobAnalysis(text).duties, [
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
    "build-and-operate-services": "Design APIs.",
  })
})

test("uses eligible unlabelled action clauses without treating pitch or requirements as duties", () => {
  const text = "We build scalable services. You will design APIs. Qualifications\nYou will mentor engineers."
  assert.deepEqual(observe(posting, text)?.responsibilities, {
    "build-and-operate-services": "You will design APIs.",
  })
})

test("structured minimum overrides description and absent requirements remain unknown", () => {
  const experience = { minimum_required_months: 0, requirements: [] }
  assert.deepEqual(observe({ ...posting, experience }, "5 years of experience").experience, { none: "Employer minimum of 0 months" })
  for (const heading of ["Preferred qualifications", "Preferred experience", "Nilai tambah", "Benefits"]) {
    const description = heading + "\n5 years of experience"
    const job = { ...posting, experience: extractExperience(posting.title, description) }
    assert.deepEqual(observe(job, description).experience, {})
  }
})

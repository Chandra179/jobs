import assert from "node:assert/strict"
import { test } from "node:test"
import { classify } from "./market.ts"

test("market rules use employer evidence independently of title and skills", () => {
  const job = { id: "a", title: "Analis Data", source_id: "a", source: "jobicy" as const, url: "", company: "PT. Bank Central Asia Tbk." }
  assert.equal(classify(job, "").company_id, "bca")
  assert.equal(classify(job, "").job_function, "Data & AI")
  assert.equal(classify({ ...job, title: "Staf Media Sosial" }, "").job_function, "Social Media")
  assert.equal(classify({ ...job, title: "Staf", tags: ["Marketing"] }, "").job_function, "Marketing")
  assert.equal(classify({ ...job, company_industry: "energy" }, "").industry, "Energy")
  const other = { ...job, company: "Shell Services", description: "We are a banking company" }
  assert.equal(classify(other, "").industry, "Unknown")
  assert.equal(classify({ ...other, company_description: other.description }, "").industry, "Banking")
})

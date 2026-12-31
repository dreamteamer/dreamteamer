// Tier 1 — the count the cap applies to, and the engine's own collections held to it.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { COLLECTION_LINE_CAP, collectionLineLength, startsCapitalised } from "../../src/record/collectionLine.ts"
import { load } from "../../src/lib/yaml.ts"

test("the count is description plus use_when, whitespace collapsed and trimmed", () => {
  assert.equal(collectionLineLength({}), 0)
  assert.equal(collectionLineLength({ description: "abc" }), 3)
  assert.equal(collectionLineLength({ description: "  a  b \n c ", use_when: "\n d\n   e\n" }), 5 + 3)
  assert.equal(collectionLineLength({ description: "é—x", use_when: null }), 3)
})

test("startsCapitalised names an ordinary capitalised first word, and nothing else", () => {
  for (const [line, word] of [
    ["Writing code", "Writing"],
    ["Writing, measuring or pinning a judge", "Writing"],
    ["A change is proposed", "A"],
    ["  Asked what happened", "Asked"],
  ])
    assert.equal(startsCapitalised(line), word, line)
  for (const line of [
    "writing code",
    "PR review lands",
    "GitHub sends a hook",
    "I am asked",
    "K8s restarts",
    "",
    undefined,
  ])
    assert.equal(startsCapitalised(line), null, String(line))
})

test("every collection the engine ships fits the cap, with both keys set", () => {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "collections")
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".collection.yaml"))
  assert.equal(files.length, 10)
  for (const f of files) {
    const d = load<{ name: string; description?: string; use_when?: string }>(
      fs.readFileSync(path.join(dir, f), "utf8")
    )
    assert.ok(d.description && d.use_when, `${d.name} carries both keys`)
    const n = collectionLineLength(d)
    assert.ok(n <= COLLECTION_LINE_CAP, `${d.name} is ${n} characters, over ${COLLECTION_LINE_CAP}`)
    assert.equal(startsCapitalised(d.use_when), null, d.name)
    assert.doesNotMatch(
      d.use_when,
      /^(use )?when\b/i,
      `${d.name}: use_when completes "Use when", it does not repeat it`
    )
  }
})

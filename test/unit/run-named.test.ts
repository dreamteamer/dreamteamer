// scripts/run-named.ts, the runner every rnd/tests record of a change request names: its title is
// anchored with its colon, so a title that is a prefix of another selects only its own tests, and a
// run where nothing ran, or something ran under another title, is refused.
import { test } from "node:test"
import assert from "node:assert/strict"
import { filesNaming, refusal, titlePattern } from "../../scripts/run-named.ts"

test("run-named: the pattern is anchored with the colon, so line 1 never selects line 10", () => {
  const re = new RegExp(titlePattern("cr-dt-011 line 1"))
  assert.ok(re.test("cr-dt-011 line 1: the status line folds both items"))
  assert.ok(!re.test("cr-dt-011 line 10: two items in the own module"))
  assert.ok(!re.test("a prefix then cr-dt-011 line 1: anywhere but the start"))
  assert.ok(new RegExp(titlePattern("a.b (c)")).test("a.b (c): metacharacters are literal"))
  assert.ok(!new RegExp(titlePattern("a.b")).test("axb: a dot is not any character"))
})

test("run-named: only the files naming the title with its colon are started", () => {
  const sources = new Map([
    ["test/integration/one.test.ts", 'test("cr-dt-011 line 1: x", () => {})'],
    ["test/integration/ten.test.ts", 'test("cr-dt-011 line 10: y", () => {})'],
    ["test/unit/none.test.ts", 'test("other: z", () => {})'],
  ])
  assert.deepEqual(filesNaming("cr-dt-011 line 1", sources), ["test/integration/one.test.ts"])
  assert.deepEqual(filesNaming("cr-dt-011 unknown", sources), [])
})

test("run-named: nothing ran, or a test ran under another title, is a refusal", () => {
  assert.match(refusal("cr-dt-011 A2", []), /no test titled "cr-dt-011 A2: …" ran/)
  assert.match(refusal("cr-dt-011 line 1", ["cr-dt-011 line 1: a", "cr-dt-011 line 10: b"]), /cr-dt-011 line 10: b/)
  assert.equal(refusal("cr-dt-011 line 1", ["cr-dt-011 line 1: a", "cr-dt-011 line 1: b"]), null)
})

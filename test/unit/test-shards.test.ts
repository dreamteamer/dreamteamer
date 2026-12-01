// The CI split of the suite (scripts/test-shards.ts, cr-release-002): `npm test -- --shard=i/n` runs one of n
// shards balanced on the seconds each file took, and ci.yml runs every shard on node 22 and on node 24. The
// promises here are the ones a split can break silently: a file that runs in no shard, or in two, or a CI
// matrix whose shard list and denominator disagree so a shard is never run at all.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { parse } from "yaml"
import { parseShard, planShards, foldTimings, readTimings, TIMINGS_FILE } from "../../scripts/test-shards.ts"

const ROOT = join(import.meta.dirname, "..", "..")
const suiteFiles = (): string[] =>
  ["unit", "integration"].flatMap(tier =>
    readdirSync(join(ROOT, "test", tier))
      .filter(n => n.endsWith(".test.ts"))
      .sort()
      .map(n => `test/${tier}/${n}`)
  )
const flat = (plan: { files: string[] }[]): string[] => plan.flatMap(s => s.files)

test("parseShard reads i/n and refuses anything else", () => {
  assert.deepEqual(parseShard("2/3"), { index: 2, total: 3 })
  assert.deepEqual(parseShard("1/1"), { index: 1, total: 1 })
  for (const bad of ["0/3", "4/3", "3", "a/b", "1/0", "-1/2", "1.5/3", ""])
    assert.throws(() => parseShard(bad), /--shard/, bad)
})

test("every file lands in exactly one shard, whatever the input order", () => {
  const files = ["a", "b", "c", "d", "e", "f", "g"].map(n => `test/integration/${n}.test.ts`)
  const timings = Object.fromEntries(files.map((f, i) => [f, ((i * 7) % 5) + 1]))
  for (const total of [1, 2, 3, 4, 7, 9]) {
    const plan = planShards(files, timings, total)
    assert.equal(plan.length, total)
    assert.deepEqual([...flat(plan)].sort(), [...files].sort(), `n=${total}`)
    const reversed = planShards([...files].reverse(), timings, total)
    assert.deepEqual(reversed, plan, `n=${total}: the plan depends on the seconds, not on the listing order`)
  }
})

test("the shards are balanced on the measured seconds, longest file first", () => {
  const t = { "x/a": 10, "x/b": 9, "x/c": 6, "x/d": 5, "x/e": 4, "x/f": 2 }
  const plan = planShards(Object.keys(t), t, 2)
  // longest-processing-time first: each file, longest first, goes to the shard with the fewest seconds so far
  assert.deepEqual(
    plan.map(s => s.seconds),
    [19, 17]
  )
  assert.deepEqual(plan[0]!.files, ["x/a", "x/d", "x/e"], "each shard starts its longest file first")
  assert.deepEqual(plan[1]!.files, ["x/b", "x/c", "x/f"])
})

test("a file with no timing yet is charged the mean of its tier, never zero", () => {
  const t = { "test/integration/a.test.ts": 30, "test/integration/b.test.ts": 10, "test/unit/u.test.ts": 0.2 }
  const files = [...Object.keys(t), "test/integration/new.test.ts"]
  const plan = planShards(files, t, 2)
  assert.equal(
    plan.reduce((sum, s) => sum + s.seconds, 0),
    30 + 10 + 0.2 + 20
  )
  assert.ok(flat(plan).includes("test/integration/new.test.ts"))
})

test("foldTimings takes the slower measurement, keeps what a run did not measure, and drops deleted files", () => {
  const prev = { "t/a": 5, "t/b": 7, "t/gone": 3 }
  const next = foldTimings(prev, [{ "t/a": 6.04 }, { "t/a": 4, "t/c": 2 }], ["t/a", "t/b", "t/c"])
  assert.deepEqual(next, { "t/a": 6, "t/b": 7, "t/c": 2 })
})

test("the committed timings plan every file of the real suite exactly once, for every shard count", () => {
  const files = suiteFiles()
  const timings = readTimings(join(ROOT, TIMINGS_FILE))
  for (const total of [1, 2, 3, 4, 5, 6]) {
    const ran = flat(planShards(files, timings, total))
    assert.equal(ran.length, files.length, `n=${total}: no file twice`)
    assert.deepEqual([...ran].sort(), [...files].sort(), `n=${total}: no file left out`)
  }
})

type Job = {
  name?: string
  strategy?: { matrix?: { node?: number[]; shard?: number[] } }
  steps: { name?: string; run?: string; uses?: string; if?: string; with?: Record<string, string> }[]
}

test("ci.yml runs every shard of the suite on node 22 and node 24, and every gate beside them", () => {
  const jobs: Record<string, Job> = parse(readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8")).jobs
  const tests = jobs["tests"]!
  const shards = tests.strategy!.matrix!.shard!
  assert.deepEqual(tests.strategy!.matrix!.node, [22, 24])
  assert.deepEqual(
    shards,
    shards.map((_, i) => i + 1),
    "the shards are numbered 1..n"
  )
  const run = tests.steps.find(s => s.name === "tests")!.run!
  assert.equal(run, `npm test -- --shard=\${{ matrix.shard }}/${shards.length}`, "the denominator is the matrix's size")
  const upload = tests.steps.find(s => s.uses?.startsWith("actions/upload-artifact"))!
  assert.equal(upload.if, "always()", "a red shard still reports its seconds")
  assert.equal(upload.with!["path"], "test/.tmp/timings.json")

  const checks = jobs["checks"]!
  assert.deepEqual(checks.strategy!.matrix!.node, [22, 24])
  const runs = checks.steps.map(s => s.run)
  for (const gate of [
    "npm run build",
    "npm run layers",
    "npm run metrics:check",
    "npm run typecheck",
    "npm run lint",
    "npm run format:check",
    "node bin/dreamteamer.js --version",
    "npm run smoke",
  ])
    assert.ok(runs.includes(gate), `checks runs ${gate}`)
  for (const s of checks.steps) assert.equal(s.if, undefined, `${s.name ?? s.uses} always runs`)
})

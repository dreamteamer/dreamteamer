#!/usr/bin/env node
// Fold measured seconds into scripts/test-timings.json, the weights `npm test -- --shard=i/n` balances on.
//
//   npm run test:timings -- <ci run id>            every test-timings-* artifact of that ci.yml run (needs gh)
//   npm run test:timings -- test/.tmp/timings.json  one or more timings files a local run wrote
//
// Then it prints what each shard count would plan. The seconds are each file's own, measured while the other
// files ran beside it (three at a time on a CI runner), so a shard's planned seconds are about three times its
// wall time there. Add a shard to ci.yml when a tests job of a green run passes 4 minutes.
import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { foldTimings, planShards, readTimings, TIMINGS_FILE, type Timings } from "./test-shards.ts"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const args = process.argv.slice(2)
if (!args.length) {
  console.error("usage: npm run test:timings -- <ci run id | timings.json …>")
  process.exit(1)
}

const runs: Timings[] = []
for (const arg of args) {
  if (/^\d+$/.test(arg)) {
    const dir = mkdtempSync(join(tmpdir(), "dt-test-timings-"))
    try {
      execFileSync("gh", ["run", "download", arg, "--pattern", "test-timings-*", "--dir", dir], {
        cwd: ROOT,
        stdio: "inherit",
        timeout: 120_000,
      })
      for (const found of walk(dir)) runs.push(JSON.parse(readFileSync(found, "utf8")))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  } else runs.push(JSON.parse(readFileSync(resolve(arg), "utf8")))
}
if (!runs.length) {
  console.error("✖ no timings found: nothing written")
  process.exit(1)
}

const existing = ["unit", "integration"].flatMap(tier =>
  readdirSync(join(ROOT, "test", tier))
    .filter(n => n.endsWith(".test.ts"))
    .map(n => `test/${tier}/${n}`)
)
const next = foldTimings(readTimings(join(ROOT, TIMINGS_FILE)), runs, existing)
writeFileSync(join(ROOT, TIMINGS_FILE), JSON.stringify(next, null, "\t") + "\n")
const total = Object.values(next).reduce((a, b) => a + b, 0)
console.log(
  `✔ ${TIMINGS_FILE}: ${Object.keys(next).length} files, ${Math.round(total)} s, from ${runs.length} measurement(s)`
)
for (let n = 1; n <= 6; n++) {
  const plan = planShards(existing, next, n)
  console.log(`  ${n} shard(s): ${plan.map(p => Math.round(p.seconds)).join(" · ")} s`)
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : name === "timings.json" ? [p] : []
  })
}

// How the suite splits across CI jobs — `npm test -- --shard=i/n` (cr-release-002).
//
// Pure, like test-select.ts: it takes the file list and the seconds each file took and returns the plan, so
// the rule is testable without running anything (test/unit/test-shards.test.ts). The glue is in scripts/test.ts
// (which shard this run is), scripts/test-reporter.ts (what each file took) and scripts/test-timings.ts (folding
// a CI run's measurements back into scripts/test-timings.json).
//
// WHY SECONDS AND NOT FILE COUNTS: the files differ by two orders of magnitude (a tier-1 file is under a
// second, prove is over a minute), so n equal-COUNT shards are n unequal-TIME shards and the run waits on the
// slowest. Longest-processing-time first — each file, longest first, onto the shard with the fewest seconds so
// far — lands within a third of the best split and is deterministic: the plan depends on the seconds and the
// names, never on the order the directory listed them in, so every job of one run computes the same plan.
//
// WHY EVERY JOB RE-PLANS RATHER THAN READING A FIXED LIST: a new test file needs no edit here. It has no
// seconds yet, so it is charged the mean of its tier and lands somewhere; the next fold measures it.
import { readFileSync } from "node:fs"
import { dirname } from "node:path"

export type Timings = Record<string, number>
export type Shard = { files: string[]; seconds: number }

// Repo-relative, committed. Rewritten by `npm run test:timings -- <run id>`.
export const TIMINGS_FILE = "scripts/test-timings.json"

export function parseShard(spec: string): { index: number; total: number } {
  const m = /^(\d+)\/(\d+)$/.exec(spec)
  const index = m ? Number(m[1]) : NaN
  const total = m ? Number(m[2]) : NaN
  if (!m || total < 1 || index < 1 || index > total)
    throw new Error(`--shard=${spec}: expected --shard=<i>/<n> with 1 <= i <= n, e.g. --shard=2/3`)
  return { index, total }
}

export function readTimings(path: string): Timings {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch {
    return {} // no measurements yet: every file is charged the same, which is a count split
  }
}

const round = (s: number): number => Math.round(s * 10) / 10

export function planShards(files: string[], timings: Timings, total: number): Shard[] {
  // A file nobody has measured yet is charged the mean of the measured files in its directory (its tier),
  // else of all measured files, else 1 s — never 0, which would pile every new file onto one shard.
  const known = (pred: (f: string) => boolean): number[] =>
    Object.entries(timings)
      .filter(([f, s]) => pred(f) && Number.isFinite(s))
      .map(([, s]) => s)
  const mean = (xs: number[]): number | undefined => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined)
  const cost = (f: string): number =>
    timings[f] ?? mean(known(k => dirname(k) === dirname(f))) ?? mean(known(() => true)) ?? 1

  const order = [...new Set(files)]
    .map(f => ({ f, s: cost(f) }))
    .sort((a, b) => b.s - a.s || (a.f < b.f ? -1 : a.f > b.f ? 1 : 0))
  const shards: Shard[] = Array.from({ length: total }, (): Shard => ({ files: [], seconds: 0 }))
  for (const { f, s } of order) {
    let least = 0
    for (let i = 1; i < total; i++) if (shards[i]!.seconds < shards[least]!.seconds) least = i
    shards[least]!.files.push(f) // appended longest first, so each shard starts its slowest file first
    shards[least]!.seconds += s
  }
  for (const sh of shards) sh.seconds = round(sh.seconds)
  return shards
}

// One run's measurements are per Node version and per shard; the same file measured twice (node 22 and node
// 24) keeps the SLOWER, because the plan is for the slowest job. A file a run did not measure keeps its
// earlier seconds; a file that no longer exists is dropped.
export function foldTimings(prev: Timings, runs: Timings[], existing: string[]): Timings {
  const measured: Timings = {}
  for (const run of runs)
    for (const [f, s] of Object.entries(run)) if (Number.isFinite(s)) measured[f] = Math.max(measured[f] ?? 0, s)
  const next: Timings = {}
  for (const f of [...existing].sort()) {
    const s = measured[f] ?? prev[f]
    if (s !== undefined) next[f] = round(s)
  }
  return next
}

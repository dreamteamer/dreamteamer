#!/usr/bin/env node
// TIER 4 — what a COLD `dt` process reads when a workspace holds a row collection (`storage.format:
// csv`), printed per command: row files read, bytes, rows decoded, folder walks, wall time, peak RSS,
// output bytes, and how often a marker planted in every ledger row appears in the output. One fresh
// process per measurement (median of 3 wall times), the built CLI, and the counting preload
// `test/helpers/countOpens.ts`. The ledger is GENERATED and written directly as files, 12 files a size
// (`test/helpers/ledger.ts`). PRINTS; asserts nothing; a timing belongs to the machine that took it.
// The same counts are asserted by `test/integration/rows-lazy-counts.test.ts`. Generated data only.
//
//   node test/perf/rows-lazy.ts [--sizes=0,10000,12000,100000]    (needs `npm run build` first)
import fs from "node:fs"
import os from "node:os"
import { buildLedger, copyLedger, dtCounted, L, MARKER } from "../helpers/ledger.ts"
import type { Ledger } from "../helpers/ledger.ts"

const SIZES = (process.argv.find(a => a.startsWith("--sizes="))?.split("=")[1] ?? "0,10000,12000,100000")
  .split(",")
  .map(Number)

function measure(lg: Ledger, args: string[], repeat = 3) {
  const walls: number[] = []
  let last
  for (let i = 0; i < repeat; i++) {
    last = dtCounted(lg.fx.root, lg.dir, args)
    walls.push(last.ms)
  }
  const c = last.counts
  return {
    exit: last.code,
    files: Object.keys(c.reads).length,
    reads: Object.values(c.reads).reduce((a: number, b: number) => a + b, 0),
    walks: c.walks.length,
    bytes: c.rowStats.bytes,
    rows_decoded: c.rowStats.rowsDecoded,
    wall_ms: Math.round(walls.sort((a, b) => a - b)[Math.floor(repeat / 2)]),
    peak_rss_mb: Math.round(c.maxRssKb / 1024),
    output_bytes: Buffer.byteLength(last.out),
    marker_hits: last.out.split(MARKER).length - 1,
  }
}

const results = []
for (const n of SIZES) {
  const lg = buildLedger(n)
  const row = lg.firstOf["2026-03"]
  const scenarios: [string, string[]][] = [
    ["status (start)", ["status"]],
    ["compile", ["compile"]],
    ["list another collection", ["list", "notes"]],
    ["get another record", ["get", "notes/note-3"]],
    ["next on another record", ["next", "notes/note-3"]],
    ["commit --dry-run, nothing pending", ["commit", "--dry-run"]],
    ["changes, nothing pending", ["changes"]],
    ["relations", ["relations"]],
    ["exports", ["exports"]],
    ["check (the whole workspace)", ["check"]],
    ...(n
      ? ([
          ["get one ledger row", ["get", `${L}/${row}`, "--json"]],
          ["list one container, by id prefix", ["list", L, "--where", '{"id":{"_starts_with":"2026-03/"}}', "--json"]],
          [
            "list one month, by date",
            ["list", L, "--where", '{"date":{"_between":["2026-03-01","2026-03-31"]}}', "--json"],
          ],
          ["list the whole ledger", ["list", L, "--json"]],
        ] as [string, string[]][])
      : []),
  ]
  for (const [scenario, args] of scenarios)
    results.push({ rows: n, ledger_bytes: lg.bytes, scenario, ...measure(lg, args) })
  // the writers, each in a fresh copy, once: add, set and rm elsewhere, then one row pending
  const once = (scenario: string, pre: string[][], args: string[]) => {
    const w = copyLedger(lg)
    for (const p of pre) dtCounted(w.fx.root, w.dir, p)
    results.push({ rows: n, ledger_bytes: lg.bytes, scenario, ...measure(w, args, 1) })
    fs.rmSync(w.fx.root, { recursive: true, force: true })
  }
  once("add another record", [], ["add", "notes", "--name", "added note"])
  once("set another record", [], ["set", "notes/note-4", "text=changed"])
  once("rm another record (its reference scan)", [], ["rm", "notes/note-1"])
  if (n) {
    const pending = [["set", `${L}/${row}`, "memo=changed"]]
    once("status, one row pending", pending, ["status"])
    once("changes, one row pending", pending, ["changes"])
    once("commit --dry-run, one row pending", pending, ["commit", "--dry-run"])
  }
  fs.rmSync(lg.fx.root, { recursive: true, force: true })
  console.error(`done ${n}`)
}
console.log(`# ${os.cpus()[0].model}, ${os.cpus().length} cores, node ${process.version}`)
console.table(results)

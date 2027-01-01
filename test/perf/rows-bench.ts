#!/usr/bin/env node
// TIER 4 — row collections (`storage.format: csv`) against one YAML file per record: the same generated
// rows, with the same ids, in both formats, through the real Store, the built CLI and git. PRINTS;
// asserts nothing; a timing belongs to the machine that took it. The counted measures are assertions in
// `test/integration/rows-lazy-counts.test.ts` and `test/integration/rows-collisions.test.ts`; this
// prints the timed ones beside them. Generated data only: invented names, neutral handles.
//
//   node --expose-gc test/perf/rows-bench.ts                  every case (rows x files)
//   node --expose-gc test/perf/rows-bench.ts --cases=100x12   one case
//   node test/perf/rows-bench.ts --collisions [--trials=200]  the merge-collision simulation only
//   node test/perf/rows-bench.ts --cache                      the decoded-file cache bound, 32 MB against ~4 files
//   node test/perf/rows-bench.ts --bulk=1000x12               N adds through the Store, both formats
//
// The collision simulation is exported (`collisions`) for the test that asserts it; importing this
// module runs nothing else.
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { pathToFileURL } from "node:url"
import { ENGINE_ROOT, workspace } from "../helpers/ws.ts"
import { Store } from "../../src/store/Store.ts"
import { columnsOf, encodeRows } from "../../src/record/rowsCsv.ts"
import { mergeRowsText } from "../../src/record/mergeRows.ts"
import { fileOfRow, rowStats, setRowCacheLimit } from "../../src/store/lib/rowFile.ts"

const TX = "ledger/entries"
const SRC = "ledger/sources"
const LIMIT = 32 * 1024 * 1024
/** Drop every decoded file this process holds (setting the limit empties the cache), keeping the bound. */
const forget = (limit = LIMIT) => setRowCacheLimit(limit)

/** A seeded generator (mulberry32): the same fixture on every run. */
export function rng(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const pad = (n: number, w = 2) => String(n).padStart(w, "0")
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12)

const collections = (format: string) => ({
  [SRC]: {
    storage: { format: "yaml" },
    ids: { from: "{{ name | slug }}" },
    fields: { name: { type: "string", required: true } },
  },
  [TX]: {
    storage: { format },
    ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
    fields: {
      name: { type: "string", required: true },
      date: { type: "date", required: true },
      amount: { type: "string", required: true, pattern: "^-?\\d+\\.\\d{2}$" },
      account: { type: "string" },
      qty: { type: "integer" },
      cleared: { type: "boolean" },
      source: { type: SRC },
      pair: { type: TX },
      tags: { type: "string", many: true },
      memo: { type: "string" },
    },
  },
})

type Row = { id: string; fields: Record<string, unknown> }
/** N rows over S months from 2024-01, ids `<YYYY-MM>/e-<hash>`, the same in both formats. */
function rowsOf(n: number, s: number): Row[] {
  const r = rng(n * 31 + s)
  const out: Row[] = []
  for (let i = 0; i < n; i++) {
    const m = i % s
    const date = `${2024 + Math.floor(m / 12)}-${pad((m % 12) + 1)}-${pad(Math.floor(r() * 28) + 1)}`
    const id = `${date.slice(0, 7)}/e-${hash(`${n}-${i}`)}`
    const f: Record<string, unknown> = {
      name: `generated entry ${i}`,
      date,
      amount: `${Math.floor(r() * 9000)}.${pad(Math.floor(r() * 100))}`,
      account: `acct-0${(i % 3) + 1}`,
      source: `${SRC}/s${i % 4}`,
    }
    if (i % 2) f.qty = Math.floor(r() * 12) + 1
    if (i % 4 === 0) f.cleared = i % 8 === 0
    if (i % 17 === 0 && i) f.pair = `${TX}/${out[Math.floor(r() * out.length)].id}`
    if (i % 10 === 0) f.tags = ["household", `q${i % 4}`]
    if (i % 6 === 0) f.memo = `note ${i}, with a comma`
    out.push({ id, fields: f })
  }
  return out
}

const NOW = "2026-01-01T00:00:00+02:00"
function build(format: string, rows: Row[]) {
  const fx = workspace({ namespaces: ["ledger"], collections: collections(format) })
  for (let i = 0; i < 4; i++) fx.store.add(SRC, { name: `s${i}` })
  const d = fx.store.descriptor(TX)
  const dir = path.join(fx.root, "data", TX)
  fs.mkdirSync(dir, { recursive: true })
  const t = performance.now()
  if (format === "csv") {
    // written directly: the add path's own cost is measured below and by --bulk
    const by = new Map<string, { id: string; fields: Record<string, unknown> }[]>()
    for (const r of rows) {
      const file = fileOfRow(dir, d, r.id)
      by.set(file, [
        ...(by.get(file) ?? []),
        { id: r.id.slice(r.id.lastIndexOf("/") + 1), fields: { created: NOW, ...r.fields } },
      ])
    }
    for (const [file, rs] of by) fs.writeFileSync(file, encodeRows(columnsOf(d), rs))
  } else for (const r of rows) fx.store.add(TX, { ...r.fields }, { id: r.id })
  const buildMs = performance.now() - t
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "seed"])
  return { fx, buildMs }
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * 0.95))]
const time = (fn: () => unknown) => {
  const t = performance.now()
  fn()
  return performance.now() - t
}
const r1 = (x: number) => Math.round(x * 10) / 10
const r2 = (x: number) => Math.round(x * 100) / 100
const dirSize = (dir: string) => {
  let files = 0,
    bytes = 0,
    blocks = 0
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue
    const s = fs.statSync(path.join(e.parentPath, e.name))
    files++
    bytes += s.size
    blocks += s.blocks * 512
  }
  return { files, bytes, blocks }
}
const gitSize = (root: string) => {
  const out = execFileSync("git", ["count-objects", "-v"], { cwd: root }).toString()
  const kb = (k: string) => Number(new RegExp(`${k}: (\\d+)`).exec(out)[1])
  return kb("size") + kb("size-pack")
}
const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const cli = (root: string, a: string[]) => {
  const t = performance.now()
  const r = spawnSync(process.execPath, [BIN, ...a], { cwd: root, encoding: "utf8", maxBuffer: 1 << 30 })
  if (r.status !== 0) throw new Error(`dt ${a.join(" ")}: ${r.stderr.slice(0, 200)}`)
  return { ms: performance.now() - t, out: r.stdout }
}

function measure(format: string, rows: Row[], nFiles: number) {
  const { fx, buildMs } = build(format, rows)
  const root = fx.root
  const dir = path.join(root, "data", TX)
  const fresh = () => {
    forget()
    return new Store({ root })
  }
  const r = rng(7)
  const pick = () => rows[Math.floor(r() * rows.length)]
  const out: Record<string, unknown> = { format }
  out.disk = dirSize(dir)
  if (format === "yaml") out.add_through_store_ms_per_row = r2(buildMs / rows.length)

  // --- read ---
  out.ids_cold_ms = r1(median(Array.from({ length: 5 }, () => time(() => fresh().ids(TX)))))
  ;(globalThis as { gc?: () => void }).gc?.()
  const heap0 = process.memoryUsage().heapUsed
  const cpu0 = process.cpuUsage()
  let held: unknown[] = []
  const one = time(() => (held = [...fresh().readAll(TX)]))
  const cpu = process.cpuUsage(cpu0)
  const heap = process.memoryUsage().heapUsed - heap0
  out.read_all_cold = {
    records: held.length,
    ms: r1(median([one, ...Array.from({ length: 4 }, () => time(() => [...fresh().readAll(TX)]))])),
    cpu_ms: r1((cpu.user + cpu.system) / 1000),
    heap_mb: r1(heap / 1e6),
  }
  out.get_cold_ms = r2(
    median(
      Array.from({ length: 15 }, () => {
        const id = pick().id
        const s = fresh()
        return time(() => s.read(TX, id))
      })
    )
  )
  const warm = fresh()
  void [...warm.readAll(TX)]
  out.get_warm_ms = r2(median(Array.from({ length: 200 }, () => time(() => warm.read(TX, pick().id)))))
  out.cli_get_ms = Math.round(
    median(Array.from({ length: 3 }, () => cli(root, ["get", `${TX}/${pick().id}`, "--json"]).ms))
  )
  out.cli_list_filter_sort_ms = Math.round(
    median(
      Array.from(
        { length: 3 },
        () =>
          cli(root, ["list", TX, "--where", '{"account":"acct-02","qty":{"_gte":6}}', "--sort", "-date", "--json"]).ms
      )
    )
  )

  // --- write, one long-lived store (the app) ---
  const s = fresh()
  const sizeOf = (f: string) => fs.statSync(f).size
  const sets: number[] = [],
    setBytes: number[] = []
  for (let i = 0; i < 40; i++) {
    const id = pick().id
    let file = ""
    sets.push(time(() => (file = s.set(TX, id, { memo: `edited ${i}` }).file)))
    setBytes.push(sizeOf(file))
  }
  const adds: number[] = []
  const monthOf = (i: number) => {
    const m = i % nFiles
    return `${2024 + Math.floor(m / 12)}-${pad((m % 12) + 1)}`
  }
  for (let i = 0; i < 40; i++) {
    const f = { name: `added ${i}`, date: `${monthOf(i)}-15`, amount: "1.00", source: `${SRC}/s0` }
    adds.push(time(() => s.add(TX, f, { id: `${monthOf(i)}/added-${pad(i, 3)}` })))
  }
  const rms: number[] = []
  for (let i = 0; i < 20; i++) rms.push(time(() => s.rm(TX, `${monthOf(i)}/added-${pad(i, 3)}`, { force: true })))
  out.set_ms = { p50: r2(median(sets)), p95: r2(p95(sets)) }
  out.add_ms = { p50: r2(median(adds)), p95: r2(p95(adds)) }
  out.rm_ms = { p50: r2(median(rms)), p95: r2(p95(rms)) }
  out.bytes_rewritten_per_set = Math.round(median(setBytes))
  out.cli_set_ms = Math.round(
    median(Array.from({ length: 3 }, (_, i) => cli(root, ["set", `${TX}/${pick().id}`, `memo=cli ${i}`]).ms))
  )
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "bench writes"])

  // --- git ---
  out.git_status_ms = r1(
    median(Array.from({ length: 5 }, () => time(() => fx.git(["status", "--porcelain", "-uall"]))))
  )
  const target = pick().id
  const file = fresh().set(TX, target, { memo: "one field, one row" }).file
  const stat = fx.git(["diff", "--numstat"]).split("\t")
  out.diff_one_field = {
    lines: `+${stat[0]} -${stat[1]}`,
    patch_bytes: execFileSync("git", ["diff"], { cwd: root }).length,
    patch_bytes_no_context: execFileSync("git", ["diff", "-U0"], { cwd: root }).length,
  }
  const g0 = gitSize(root)
  const commits = [
    time(() => {
      fx.git(["add", "--", path.relative(root, file)])
      fx.git(["commit", "-qm", "one row"])
    }),
  ]
  for (let i = 0; i < 20; i++) {
    const f = fresh().set(TX, i % 2 ? target : pick().id, { memo: `commit ${i}` }).file
    commits.push(
      time(() => {
        fx.git(["add", "--", path.relative(root, f)])
        fx.git(["commit", "-qm", `row ${i}`])
      })
    )
  }
  out.git_add_commit_ms = r1(median(commits))
  out.git_growth_kb_per_commit_loose = r1((gitSize(root) - g0) / commits.length)
  fx.git(["gc", "-q"])
  out.git_total_kb_after_gc = gitSize(root)
  // the engine's own answer: `dt history` of one record, which for a row reads only the commits that
  // changed one of its values
  let hist = ""
  out.history_one_record = {
    ms: Math.round(
      median(
        Array.from({ length: 3 }, () => {
          const h = cli(root, ["history", `${TX}/${target}`])
          hist = h.out
          return h.ms
        })
      )
    ),
    lines: hist.split("\n").filter(Boolean).length,
  }
  out.last_modified_every_record_ms = r1(
    median(
      Array.from({ length: 3 }, () =>
        time(() => {
          if (format === "csv")
            for (const f of fs.readdirSync(dir))
              execFileSync("git", ["blame", "--line-porcelain", "--", path.join(path.relative(root, dir), f)], {
                cwd: root,
                maxBuffer: 1 << 30,
              })
          else
            execFileSync("git", ["log", "--name-only", "--format=%H%x09%aI", "--", path.relative(root, dir)], {
              cwd: root,
              maxBuffer: 1 << 30,
            })
        })
      )
    )
  )
  if (format === "csv") {
    // the same answer from ONE git process: the newest commit whose patch adds a line starting with each id
    let n = 0
    out.last_modified_every_row_one_log_ms = r1(
      median(
        Array.from({ length: 3 }, () =>
          time(() => {
            const log = execFileSync("git", ["log", "-p", "-U0", "--format=@%H", "--", path.relative(root, dir)], {
              cwd: root,
              maxBuffer: 1 << 30,
            }).toString()
            const last = new Map<string, string>()
            let sha = ""
            for (const l of log.split("\n")) {
              if (l[0] === "@") sha = l.slice(1)
              else if (l[0] === "+" && l[1] !== "+") {
                const id = l.slice(1, l.indexOf(","))
                if (!last.has(id)) last.set(id, sha)
              }
            }
            n = last.size
          })
        )
      )
    )
    out.last_modified_rows_answered = n
  }
  fs.rmSync(root, { recursive: true, force: true })
  return out
}

/** Bulk import: N rows through `store.add`, one at a time, both formats. */
function bulk(n: number, s: number) {
  const rows = rowsOf(n, s)
  const out: Record<string, unknown> = {}
  for (const format of ["yaml", "csv"]) {
    const fx = workspace({ namespaces: ["ledger"], collections: collections(format) })
    for (let i = 0; i < 4; i++) fx.store.add(SRC, { name: `s${i}` })
    const t = performance.now()
    for (const r of rows) fx.store.add(TX, { ...r.fields }, { id: r.id })
    const ms = performance.now() - t
    out[format] = { total_ms: Math.round(ms), per_row_ms: r2(ms / n) }
    fs.rmSync(fx.root, { recursive: true, force: true })
  }
  return out
}

/**
 * The decoded-file cache bound (`src/store/lib/rowFile.ts`): 1,000 point reads that jump between the
 * months of a 12,000-row ledger in 12 files, through one open store, with the cache at its 32 MB bound
 * and at a bound that holds about four files. Reference resolution reads this way.
 */
function cache(n = 12000, files = 12) {
  const rows = rowsOf(n, files)
  const { fx } = build("csv", rows)
  const dir = path.join(fx.root, "data", TX)
  const perFile = dirSize(dir).bytes / files
  const r = rng(11)
  const ids = Array.from({ length: 1000 }, () => rows[Math.floor(r() * rows.length)].id)
  const out = []
  for (const [label, limit] of [
    ["32 MB", LIMIT],
    ["~4 files", Math.round(perFile * 4.5)],
  ] as const) {
    forget(limit)
    const s = new Store({ root: fx.root })
    const before = rowStats()
    let peak = 0
    const ms = time(() => {
      for (const id of ids) {
        s.read(TX, id)
        peak = Math.max(peak, rowStats().cachedBytes)
      }
    })
    const after = rowStats()
    out.push({
      cache_bound: label,
      bound_bytes: limit,
      reads: ids.length,
      ms: Math.round(ms),
      files_decoded: after.opens - before.opens,
      rows_decoded: after.rowsDecoded - before.rowsDecoded,
      peak_cached_bytes: peak,
    })
  }
  forget()
  fs.rmSync(fx.root, { recursive: true, force: true })
  return { rows: n, files, bytes_per_file: Math.round(perFile), runs: out }
}

// ---------------------------------------------------------------- merge collisions

/** The 30 scenarios: rows in the file (a 100-, 1,000- and 10,000-row ledger over 12 files) x id shape x what each side does. */
export const SIZES = [8, 83, 833]
export const SHAPES = ["hash", "time-ordered"] as const
export const DOES = [
  [1, 0],
  [5, 0],
  [0, 1],
  [0, 5],
  [5, 5],
] as const

const HEADER = "id,date,amount,account,memo\n"
const line = (id: string, v: number) => `${id},2026-03-10,${v}.00,acct-01,\n`
/** A file of `id -> value`, canonical: sorted by id as the engine writes it. */
const text = (m: Map<string, number>) =>
  HEADER +
  [...m]
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .map(([id, v]) => line(id, v))
    .join("")
/** The rows a merged file holds, as `id -> amount cell`; null when it holds markers or a line that is not a row. */
function decoded(t: string): Map<string, string> | null {
  const [head, ...body] = t.split("\n").filter(Boolean)
  if (`${head}\n` !== HEADER) return null
  const out = new Map<string, string>()
  for (const l of body) {
    const c = l.split(",")
    if (c.length !== 5 || out.has(c[0])) return null
    out.set(c[0], c[2])
  }
  return out
}

export interface Trial {
  /** the file-per-record control: each record merged on its own, conflicting only when both sides changed it differently */
  control: { conflict: boolean; records: Map<string, string> }
  /** the engine's merge by id (`mergeRowsText`, what the driver runs) */
  byId: { conflict: boolean; rows: Map<string, string> | null }
  /** git's own line merge of the same three texts, when asked for */
  gitLine?: boolean
}
export interface Scenario {
  rows_in_file: number
  ids: (typeof SHAPES)[number]
  each_side: string
  trials: Trial[]
}

/**
 * Two sessions branch from one file of R rows; each adds `k` rows and edits `e` rows (a different
 * value on each side), then the branches merge. The control is one file per record merged record by
 * record. `gitLine` also runs `git merge-file` on the texts, which is what the file gets without the
 * driver.
 */
export function collisions({
  sizes = SIZES,
  trials = 200,
  gitLine = false,
}: { sizes?: number[]; trials?: number; gitLine?: boolean } = {}): Scenario[] {
  const tmp = gitLine ? fs.mkdtempSync(path.join(os.tmpdir(), "dt-rows-merge-")) : ""
  const out: Scenario[] = []
  for (const R of sizes)
    for (const shape of SHAPES) {
      const baseIds =
        shape === "hash"
          ? Array.from({ length: R }, (_, i) => `e-${hash(`b${i}`)}`)
          : Array.from({ length: R }, (_, i) => `2026-03-${pad(i, 6)}`)
      const base = new Map(baseIds.map(id => [id, 1]))
      for (const [k, e] of DOES) {
        const r = rng(R * 1000 + k * 10 + e + (shape === "hash" ? 1 : 2))
        const scenario: Scenario = { rows_in_file: R, ids: shape, each_side: `${k} adds, ${e} edits`, trials: [] }
        for (let t = 0; t < trials; t++) {
          const side = (tag: number) => {
            const rows = new Map(base)
            const edited = new Set<string>()
            while (edited.size < e) edited.add(baseIds[Math.floor(r() * R)])
            for (const id of edited) rows.set(id, tag)
            for (let i = 0; i < k; i++)
              rows.set(
                shape === "hash" ? `e-${hash(`${tag}-${t}-${i}-${r()}`)}` : `2026-03-${pad(R + i, 6)}-${tag}`,
                tag
              )
            return rows
          }
          const [a, b] = [side(2), side(3)]
          // the control: every record on its own three-way merge
          const records = new Map<string, string>()
          let conflict = false
          for (const id of new Set([...base.keys(), ...a.keys(), ...b.keys()])) {
            const [vb, va, vt] = [base.get(id), a.get(id), b.get(id)]
            const v = va === vt ? va : va === vb ? vt : vt === vb ? va : ((conflict = true), va)
            if (v !== undefined) records.set(id, `${v}.00`)
          }
          const [tb, ta, tt] = [text(base), text(a), text(b)]
          const m = mergeRowsText(tb, ta, tt)
          const trial: Trial = {
            control: { conflict, records },
            byId: { conflict: m.conflicts.length > 0, rows: m.conflicts.length ? null : decoded(m.text) },
          }
          if (gitLine) {
            for (const [f, s] of [
              ["base", tb],
              ["a", ta],
              ["b", tt],
            ])
              fs.writeFileSync(path.join(tmp, f), s)
            trial.gitLine = spawnSync("git", ["merge-file", "-p", "a", "base", "b"], { cwd: tmp }).status !== 0
          }
          scenario.trials.push(trial)
        }
        out.push(scenario)
      }
    }
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
  return out
}

/** Does the merge by id keep exactly the control's records? Null when it conflicted (there is no merged file to compare). */
export function sameAsControl(trial: Trial): boolean | null {
  if (trial.byId.conflict) return null
  const got = trial.byId.rows
  const want = trial.control.records
  return !!got && got.size === want.size && [...want].every(([id, v]) => got.get(id) === v)
}

function collisionTable(trials: number) {
  const pct = (xs: Trial[], f: (t: Trial) => boolean) => r1((100 * xs.filter(f).length) / xs.length)
  return collisions({ trials, gitLine: true }).map(s => ({
    rows_in_file: s.rows_in_file,
    ids: s.ids,
    each_side: s.each_side,
    conflict_pct_file_per_record: pct(s.trials, t => t.control.conflict),
    conflict_pct_rows_git_line_merge: pct(s.trials, t => !!t.gitLine),
    conflict_pct_rows_merge_by_id: pct(s.trials, t => t.byId.conflict),
    merges_losing_or_changing_a_row: s.trials.filter(t => sameAsControl(t) === false).length,
  }))
}

// ---------------------------------------------------------------- main
const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  const args = process.argv.slice(2)
  const flag = (n: string) => args.includes(`--${n}`)
  const opt = (n: string, d?: string) => args.find(a => a.startsWith(`--${n}=`))?.split("=")[1] ?? d
  if (flag("collisions")) console.log(JSON.stringify(collisionTable(Number(opt("trials", "200"))), null, 1))
  else if (flag("cache")) console.log(JSON.stringify(cache(), null, 1))
  else if (opt("bulk")) {
    const [n, s] = opt("bulk").split("x").map(Number)
    console.log(JSON.stringify(bulk(n, s)))
  } else {
    const cases = opt("cases", "100x12,1000x12,10000x12,12000x12,10000x36,10000x1")
      .split(",")
      .map(c => c.split("x").map(Number))
    const results = []
    for (const [n, s] of cases) {
      const rows = rowsOf(n, s)
      results.push({ rows: n, files: s, yaml: measure("yaml", rows, s), csv: measure("csv", rows, s) })
      console.error(`done ${n}x${s}`)
    }
    console.log(
      JSON.stringify(
        {
          machine: `${os.cpus()[0].model}, ${os.cpus().length} cores, node ${process.version}`,
          results,
          bulk_1000x12: bulk(1000, 12),
        },
        null,
        1
      )
    )
  }
}

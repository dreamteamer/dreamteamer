// A GENERATED ledger for the counted measures and the cold-start bench: `n` rows of the row collection
// `ledger/entries` in 12 monthly files, written directly as files (no Store write, so a 100,000-row
// fixture costs one encode per file), with MARKER in a cell of every row. Beside it: `notes`, a YAML
// collection nothing in the ledger names; `links`, a YAML collection whose records reference ledger
// rows; and `ledger/papers`, a small row collection whose `entries` field is the inverse of a ledger
// row's `papers`. Invented values and neutral handles only.
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyWorkspace, ENGINE_ROOT, SPAWN_TIMEOUT_MS, workspace } from "./ws.ts"
import type { Fixture } from "./ws.ts"
import { columnsOf, encodeRows } from "../../src/record/rowsCsv.ts"
import { fileOfRow } from "../../src/store/lib/rowFile.ts"

export const L = "ledger/entries"
export const P = "ledger/papers"
export const MARKER = "MARKER-LEDGER-CELL"
const MONTHLY = { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" }
const pad = (n: number) => String(n).padStart(2, "0")
export const MONTHS = [...Array(12)].map((_, m) => `2026-${pad(m + 1)}`)

const COLLECTIONS = {
  notes: {
    storage: { format: "yaml" },
    ids: { from: "{{ name | slug }}" },
    fields: {
      name: { type: "string", required: true },
      text: { type: "string" },
      kind: { type: "string", enum: ["a", "b"] },
      rank: { type: "position" },
    },
  },
  links: {
    storage: { format: "yaml" },
    ids: { from: "{{ name | slug }}" },
    fields: { name: { type: "string", required: true }, entry: { type: L } },
  },
  [P]: {
    storage: { format: "csv" },
    ids: MONTHLY,
    fields: {
      name: { type: "string", required: true },
      date: { type: "date", required: true },
      entries: { type: L, many: true, mirror_of: "papers" },
    },
  },
  [L]: {
    storage: { format: "csv" },
    ids: MONTHLY,
    fields: {
      name: { type: "string", required: true },
      date: { type: "date", required: true },
      amount: { type: "string", required: true },
      memo: { type: "string" },
      papers: { type: P, many: true },
    },
  },
}

export interface Ledger {
  fx: Fixture
  /** the ledger's folder, absolute — what the counting preload watches */
  dir: string
  /** one row id per month, `2026-MM/e-…` */
  firstOf: Record<string, string>
  /** the row file of a month, relative to `dir` */
  fileOf: (month: string) => string
  bytes: number
}

/** `n` ledger rows over 12 months, 20 notes, 3 links to ledger rows, one paper per month; committed. */
export function buildLedger(n: number): Ledger {
  const fx = workspace({ namespaces: ["ledger"], collections: COLLECTIONS })
  const d = fx.store.descriptor(L)
  const dir = path.join(fx.root, "data", "ledger")
  const byFile = new Map<string, { id: string; fields: Record<string, unknown> }[]>()
  const firstOf: Record<string, string> = {}
  for (let i = 0; i < n; i++) {
    const month = MONTHS[i % 12]
    const local = `e-${createHash("sha256").update(`row-${i}`).digest("hex").slice(0, 12)}`
    firstOf[month] ??= `${month}/${local}`
    const file = fileOfRow(fx.store.dir(d), d, `${month}/${local}`)
    const rows = byFile.get(file) ?? byFile.set(file, []).get(file)
    rows.push({
      id: local,
      fields: {
        created: "2026-01-01T00:00:00+00:00",
        name: local,
        date: `${month}-${pad((i % 28) + 1)}`,
        amount: `${i % 9000}.${pad(i % 100)}`,
        memo: `${MARKER} ${i}`,
      },
    })
  }
  let bytes = 0
  for (const [file, rows] of byFile) {
    const text = encodeRows(columnsOf(d), rows)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
    bytes += Buffer.byteLength(text)
  }
  const p = fx.store.descriptor(P)
  for (const month of MONTHS.slice(0, 4)) {
    const file = fileOfRow(fx.store.dir(p), p, `${month}/paper`)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const row = { created: "2026-01-01T00:00:00+00:00", name: "paper", date: `${month}-01` }
    fs.writeFileSync(file, encodeRows(columnsOf(p), [{ id: "paper", fields: row }]))
  }
  for (let i = 0; i < 20; i++) fx.store.add("notes", { name: `note ${i}`, text: "unrelated", kind: "a" })
  if (n)
    for (const m of ["2026-05", "2026-06", "2026-07"])
      fx.store.add("links", { name: `link ${m}`, entry: `${L}/${firstOf[m]}` })
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "seed"])
  const fileOf = (month: string) => path.relative(dir, fileOfRow(fx.store.dir(d), d, `${month}/x`))
  return { fx, dir, firstOf, fileOf, bytes }
}

/** A fresh copy of a built ledger, for a test that writes. */
export function copyLedger(lg: Ledger): Ledger {
  const fx = copyWorkspace(lg.fx)
  return { ...lg, fx, dir: path.join(fx.root, "data", "ledger") }
}

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const PRELOAD = path.join(ENGINE_ROOT, "test", "helpers", "countOpens.ts")

export interface Counts {
  reads: Record<string, number>
  walks: string[]
  written: string[]
  rowStats: { opens: number; bytes: number; rowsDecoded: number; cachedBytes: number }
  maxRssKb: number
}
export interface Counted {
  code: number | null
  /** stdout and stderr, the counts line taken out */
  out: string
  counts: Counts
  ms: number
}

/** One cold `dt` process in `root`, counted under `dir` by the preload. */
export function dtCounted(root: string, dir: string, args: string[]): Counted {
  const t = performance.now()
  const r = spawnSync(process.execPath, ["--import", PRELOAD, BIN, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT_MS,
    maxBuffer: 1 << 30,
    env: {
      ...process.env,
      DT_TEST_COUNT_DIR: dir,
      GIT_AUTHOR_NAME: "dreamteamer test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "dreamteamer test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
    },
  })
  const ms = performance.now() - t
  const stderr = r.stderr ?? ""
  const at = stderr.lastIndexOf("\nDT_COUNTS ")
  if (at < 0) throw new Error(`dt ${args.join(" ")}: no counts line (exit ${r.status})\n${stderr.slice(0, 500)}`)
  const counts = JSON.parse(stderr.slice(at + "\nDT_COUNTS ".length).split("\n")[0]) as Counts
  return { code: r.status, out: (r.stdout ?? "") + stderr.slice(0, at), counts, ms }
}

/** Distinct row files read. */
export const filesRead = (c: Counts): string[] => Object.keys(c.reads).sort()

// Tier 2 — `dt relocate` across a change of storage format, both ways, and to canonical, on 2,780
// GENERATED ledger-shaped records (invented fields, neutral handles). Ids are kept; the reconciliation
// manifest is equal each way; what cannot be carried stops the plan as kinds and counts; `created` is
// stamped from git before a file goes; a pending row in a file it must write refuses it; nothing is left
// beside the data; a kill between two file writes leaves every record in one form, and a second run
// finishes. Generated data only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { compileQuietly, ENGINE_ROOT, seedOnce, SPAWN_TIMEOUT_MS, workspace, writeCollection } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { dropLock, dtKilled, gitPaths, onlyRows } from "../helpers/rows.ts"
import { Store } from "../../src/store/Store.ts"
import { serialize } from "../../src/record/serialize.ts"
import { parseRecord } from "../../src/record/records.ts"
import { manifestOf, readAs } from "../../src/store/relocateFormat.ts"
import { columnsOf, isCanonical } from "../../src/record/rowsCsv.ts"
import { writeRow } from "../../src/store/lib/rowFile.ts"

const E = "ledger/entries"
const V = "ledger/vendors"
const N = 2780
const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const MONTHLY = { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" }
const entries = (format: string) => ({
  storage: { format },
  ids: MONTHLY,
  fields: {
    name: { type: "string", required: true },
    date: { type: "date", required: true },
    amount: { type: "string" },
    units: { type: "integer" },
    rate: { type: "number" },
    kind: { type: "string", enum: ["in", "out"] },
    vendor: { type: V },
    pair: { type: E },
    tags: { type: "string", many: true },
    memo: { type: "string" },
  },
})
const pad = (i: number) => String(i).padStart(4, "0")
const month = (i: number) => `2026-${String(((i - 1) % 12) + 1).padStart(2, "0")}`
/** Record i: ids `2026-MM/eNNNN`, local ids unique across months. Month 01 has no `created`: git stamps it. */
const original = (i: number): Record<string, unknown> => ({
  name: `e${pad(i)}`,
  date: `${month(i)}-${String((i % 27) + 1).padStart(2, "0")}`,
  ...(month(i) === "2026-01" ? {} : { created: `${month(i)}-01T09:00:00+00:00` }),
  amount: `${i % 500}.${String(i % 100).padStart(2, "0")}`,
  units: i * 3,
  rate: i / 8,
  kind: i % 2 ? "in" : "out",
  vendor: `${V}/vendor-${String.fromCharCode(97 + (i % 5))}`,
  ...(i > 1 ? { pair: `${E}/${month(i - 1)}/e${pad(i - 1)}` } : {}),
  tags: i % 3 ? ["acct-01", `t${i % 7}`] : [],
  memo: i % 11 === 0 ? null : i % 4 ? `note, "quoted" ${i}\nsecond line` : `plain ${i}`,
})
const idOf = (i: number) => `${month(i)}/e${pad(i)}`
const yamlOf = (fx: Fixture, id: string) => path.join(fx.root, "data", E, `${id}.entry.yaml`)
const csvOf = (fx: Fixture, container: string) => path.join(fx.root, "data", E, `${container}.entry.csv`)
const MONTHS = [...Array(12)].map((_, m) => month(m + 1))

const seeded = seedOnce(() => {
  const fx = workspace({
    namespaces: ["ledger"],
    collections: {
      [V]: { storage: { format: "yaml" }, ids: { from: "{{ name | slug }}" }, fields: { name: { type: "string" } } },
      [E]: entries("yaml"),
      notes: {
        storage: { format: "yaml" },
        ids: { from: "{{ name | slug }}" },
        fields: { name: { type: "string" }, entry: { type: E } },
      },
    },
  })
  for (const v of "abcde") fx.store.add(V, { name: `vendor-${v}` })
  const d = fx.store.descriptor(E)
  for (let i = 1; i <= N; i++) {
    fs.mkdirSync(path.dirname(yamlOf(fx, idOf(i))), { recursive: true })
    fs.writeFileSync(yamlOf(fx, idOf(i)), serialize(d, original(i)))
  }
  fx.store.add("notes", { name: "n1", entry: `${E}/${idOf(7)}` })
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "seed"])
  return fx
})

/** Declare the collection in `format`, compile, and hand back a fresh store. */
function declare(fx: Fixture, format: string, c = E, desc: Record<string, unknown> = entries(format)): Store {
  writeCollection(fx.root, c, desc)
  compileQuietly(fx.ws)
  return (fx.store = new Store(fx.ws))
}
const manifest = (fx: Fixture, format: string, c = E) =>
  manifestOf(fx.store.descriptor(c), readAs(fx.store, c, [format as never]).values())
/** The dry run's JSON: 2,780 moves and hashes are past spawnSync's default 1 MB, so read it with room. */
const dryRun = (fx: Fixture, c = E) => {
  const r = spawnSync(process.execPath, [BIN, "relocate", c, "--dry-run", "--json"], {
    cwd: fx.root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: SPAWN_TIMEOUT_MS,
  })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, plan: r.stdout ? JSON.parse(r.stdout) : null }
}
const relocate = (fx: Fixture, c = E) => {
  const r = fx.dt("relocate", c)
  assert.equal(r.code, 0, r.stderr)
  fx.store = new Store(fx.ws)
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const rowIds = (fx: Fixture) => new Set([...fx.store.readAll(E)].map(r => r.id))

describe("relocate: files to rows and back", () => {
  test("files → rows: ids and manifest kept, created stamped from git, nothing beside the data", () => {
    const fx = seeded()
    const m0 = manifest(fx, "yaml")
    assert.equal(m0.count, N)
    const commitDate = fx.git(["log", "-1", "--format=%aI"])
    declare(fx, "csv")
    const before = gitPaths(fx)
    const dry = dryRun(fx)
    assert.equal(dry.code, 0, dry.stderr)
    assert.deepEqual(dry.plan.manifest, JSON.parse(JSON.stringify(m0)), "the dry run's manifest is the files' own")
    assert.equal(dry.plan.moves.length, N)
    assert.equal(dry.plan.nulls, Math.floor(N / 11), "explicit nulls are counted")
    assert.ok(fs.existsSync(yamlOf(fx, idOf(1))), "a dry run writes nothing")
    relocate(fx)
    assert.deepEqual(manifest(fx, "csv"), m0)
    const ids = rowIds(fx)
    for (let i = 1; i <= N; i++) assert.ok(ids.has(idOf(i)), idOf(i))
    assert.equal(ids.size, N)
    for (const m of MONTHS) assert.ok(fs.existsSync(csvOf(fx, m)))
    const stamped = fx.store.read(E, idOf(1)).fields.created as string
    assert.equal(new Date(stamped).getTime(), new Date(commitDate).getTime(), "created came from git")
    onlyRows(fx, before, { [E]: "entry" })
    // the same rows written one at a time, in reverse, by the row primitive give the very same bytes
    const f = csvOf(fx, "2026-03")
    const text = fs.readFileSync(f, "utf8")
    const rows = [...fx.store.readAll(E, { within: "2026-03/" })].reverse()
    fs.rmSync(f)
    for (const r of rows) writeRow(fx.store.descriptor(E), f, r.id, r.fields)
    assert.equal(fs.readFileSync(f, "utf8"), text)
    const check = fx.dt("check")
    assert.equal(check.code, 0, check.stdout + check.stderr)
  })

  test("rows → files after N further writes: equal to the rows plus those writes; every reference resolves", () => {
    const fx = seeded()
    const originals = new Map([...Array(N)].map((_, k) => [idOf(k + 1), original(k + 1)]))
    const stampOf = new Map<string, unknown>()
    declare(fx, "csv")
    relocate(fx)
    for (const r of fx.store.readAll(E)) stampOf.set(r.id, r.fields.created)
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "to rows"])
    // N further writes through the CLI, published
    assert.equal(fx.dt("add", E, "--name", "extra-1", "--date", "2026-05-09", "--amount", "7.25").code, 0)
    assert.equal(fx.dt("set", `${E}/${idOf(20)}`, "--amount", "999.99").code, 0)
    assert.equal(fx.dt("rm", `${E}/${idOf(N)}`).code, 0)
    assert.equal(fx.dt("commit", "-m", "writes").code, 0)
    fx.store = new Store(fx.ws)
    const withWrites = manifest(fx, "csv")
    assert.equal(withWrites.count, N)
    declare(fx, "yaml")
    const before = gitPaths(fx)
    const dry = dryRun(fx)
    assert.equal(dry.code, 0, dry.stderr)
    assert.deepEqual(dry.plan.manifest, JSON.parse(JSON.stringify(withWrites)))
    relocate(fx)
    assert.deepEqual(manifest(fx, "yaml"), withWrites, "the files are the rows plus the writes")
    const d = fx.store.descriptor(E)
    for (const [id, o] of originals) {
      if (id === idOf(N)) {
        assert.ok(!fs.existsSync(yamlOf(fx, id)), "the removed row stays removed")
        continue
      }
      const want = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null))
      if (id === idOf(20)) want.amount = "999.99"
      want.created ??= stampOf.get(id)
      assert.deepEqual(parseRecord(yamlOf(fx, id), d), want, id)
    }
    assert.equal(parseRecord(yamlOf(fx, "2026-05/extra-1"), d).amount, "7.25")
    assert.equal(fs.readdirSync(path.join(fx.root, "data", E)).filter(f => f.endsWith(".csv")).length, 0)
    const stray = gitPaths(fx)
    for (const p of stray) if (!before.has(p)) assert.ok(p.startsWith(`data/${E}/`), p)
    const check = fx.dt("check")
    assert.equal(check.code, 0, check.stdout + check.stderr)
  })
})

describe("relocate: publishing", () => {
  test("with auto-commit on it commits itself, once, and leaves nothing pending", () => {
    const fx = seeded()
    const pkgFile = path.join(fx.root, "package.json")
    const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
    pkg.dreamteamer.auto_commit = true
    fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
    declare(fx, "csv")
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "declare rows"])
    const commits = () => Number(fx.git(["rev-list", "--count", "HEAD"]))
    const n = commits()
    relocate(fx)
    assert.equal(commits(), n + 1)
    assert.match(
      fx.git(["log", "-1", "--format=%s"]),
      new RegExp(`^dreamteamer: ${E} relocate ${N} record\\(s\\) to csv$`)
    )
    assert.equal(fx.git(["status", "--porcelain", "--", "data"]), "")
  })

  test("without auto-commit, dt commit <c> publishes the whole move, each way: the old format's files go too", () => {
    const fx = workspace({
      namespaces: ["ledger"],
      collections: { [E]: { ...entries("yaml"), fields: { name: { type: "string" }, date: { type: "date" } } } },
    })
    for (const [name, date] of [
      ["a", "2026-01-02"],
      ["b", "2026-01-03"],
      ["c", "2026-02-04"],
    ])
      fx.store.add(E, { name, date })
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "seed"])
    for (const format of ["csv", "yaml"]) {
      declare(fx, format, E, { ...entries(format), fields: { name: { type: "string" }, date: { type: "date" } } })
      fx.git(["add", "-A", "modules", ".gitattributes"])
      fx.git(["commit", "-qm", `declare ${format}`])
      const attrs = fs.readFileSync(path.join(fx.root, ".gitattributes"), "utf8")
      assert.equal(/entries.*merge=dreamteamer-rows/.test(attrs), format === "csv", `${format}: the merge line`)
      relocate(fx)
      const dry = fx.dt("commit", E, "--dry-run")
      // each record's old form going and new form coming is one record changed: the report folds the pair
      for (const part of [/\b3 rm\b/, /\b3 add\b/, /ledger\/entries: 3 updated/])
        assert.match(dry.stdout, part, `${format}: the move is pending whole: ${dry.stdout}${dry.stderr}`)
      const r = fx.dt("commit", E, "-m", `to ${format}`)
      assert.equal(r.code, 0, r.stderr)
      assert.equal(fx.git(["status", "--porcelain", "--", "data"]), "", `${format}: nothing left pending`)
      assert.deepEqual([...fx.store.readAll(E)].map(x => x.id).sort(), ["2026-01/a", "2026-01/b", "2026-02/c"])
    }
  })

  test("a row added in the new format before the relocate, in a container that sorts last: the relocate completes", () => {
    const fx = workspace({
      namespaces: ["ledger"],
      collections: { [E]: { ...entries("yaml"), fields: { name: { type: "string" }, date: { type: "date" } } } },
    })
    for (const date of ["2026-01-02", "2026-02-03", "2026-03-04"]) fx.store.add(E, { name: `n${date}`, date })
    declare(fx, "csv", E, { ...entries("csv"), fields: { name: { type: "string" }, date: { type: "date" } } })
    assert.equal(fx.dt("add", E, "--name", "fresh", "--date", "2026-03-09").code, 0)
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "mixed"])
    const dry = dryRun(fx)
    assert.equal(dry.code, 0, dry.stderr)
    assert.deepEqual(dry.plan.problems, [])
    relocate(fx)
    assert.equal([...fx.store.readAll(E)].length, 4)
  })
})

describe("relocate: what cannot be carried, and refusals", () => {
  test("one-segment ids stop the plan with a count, and convert after dt rename", () => {
    const fx = seeded()
    const P = "ledger/payees"
    const desc = (format: string) => ({
      storage: { format },
      ids: { from: "{{ name | slug }}" },
      fields: { name: { type: "string" } },
    })
    declare(fx, "yaml", P, desc("yaml"))
    for (let i = 1; i <= 5; i++) fx.store.add(P, { name: `payee-${i}` })
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "payees"])
    declare(fx, "csv", P, desc("csv"))
    const dry = dryRun(fx, P)
    assert.equal(dry.code, 1)
    assert.deepEqual(dry.plan.problems, [
      `${P}: cannot be carried — id names no file (dt rename each into a container BEFORE storage.format says csv: set the format back, rename, set it again): 5`,
    ])
    assert.doesNotMatch(dry.stdout + dry.stderr, /payee-\d/, "no id is printed")
    assert.notEqual(fx.dt("relocate", P).code, 0)
    declare(fx, "yaml", P, desc("yaml"))
    for (let i = 1; i <= 5; i++) assert.equal(fx.dt("rename", `${P}/payee-${i}`, `2026-03/payee-${i}`).code, 0)
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "renamed"])
    declare(fx, "csv", P, desc("csv"))
    relocate(fx, P)
    assert.equal([...fx.store.readAll(P)].length, 5)
  })

  test("unknown fields, body text, a wrong type and an id no row can start: kinds and counts, no value, no id", () => {
    const fx = seeded()
    const T = "ledger/things"
    const desc = (format: string) => ({
      storage: { format },
      ids: MONTHLY,
      fields: { name: { type: "string" }, date: { type: "date" }, units: { type: "integer" } },
    })
    const d = declare(fx, "md", T, desc("md")).descriptor(T)
    const put = (id: string, text: string) => {
      const f = path.join(fx.root, "data", T, `${id}.thing.md`)
      fs.mkdirSync(path.dirname(f), { recursive: true })
      fs.writeFileSync(f, text)
    }
    put("2026-01/ok", serialize(d, { name: "ok", units: 1 }))
    put(
      "2026-01/extra",
      serialize(d, { name: "mark-value-1", units: 2 }).replace("---\n", "---\nbogus: mark-value-2\n")
    )
    put("2026-01/prose", serialize(d, { name: "p" }) + "mark-value-3 prose\n")
    put("2026-01/typed", serialize(d, { name: "t", units: "mark-value-4" } as never))
    put("2026-01/mark,id", serialize(d, { name: "c" }))
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "things"])
    declare(fx, "csv", T, desc("csv"))
    const dry = dryRun(fx, T)
    assert.equal(dry.code, 1)
    assert.deepEqual(dry.plan.problems.sort(), [
      `${T}: cannot be carried — body text: 1`,
      `${T}: cannot be carried — local id cannot start a row: 1`,
      `${T}: cannot be carried — unknown field: 1`,
      `${T}: cannot be carried — wrong type in field units: 1`,
    ])
    const r = fx.dt("relocate", T)
    assert.notEqual(r.code, 0)
    assert.doesNotMatch(r.stdout + r.stderr, /mark/, "no value and no id is printed")
    assert.ok(fs.existsSync(path.join(fx.root, "data", T, "2026-01", "ok.thing.md")), "nothing was moved")
  })

  test("on the way back to files, two ids differing only in letter case stop the plan", () => {
    const fx = seeded()
    const T = "ledger/cased"
    const desc = (format: string) => ({
      storage: { format, suffix: "case" },
      ids: MONTHLY,
      fields: { name: { type: "string" }, date: { type: "date" } },
    })
    declare(fx, "csv", T, desc("csv"))
    fs.mkdirSync(path.join(fx.root, "data", T), { recursive: true })
    fs.writeFileSync(path.join(fx.root, "data", T, "2026-01.case.csv"), "id,name\nAb,mark-1\nab,mark-2\nzz,z\n")
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "cased"])
    declare(fx, "yaml", T, desc("yaml"))
    const dry = dryRun(fx, T)
    assert.equal(dry.code, 1)
    assert.deepEqual(dry.plan.problems, [`${T}: cannot be carried — ids that differ only in letter case: 2`])
  })

  test("on the way to rows, two file names differing only in letter case stop the plan", () => {
    const fx = seeded()
    const T = "ledger/cased"
    const desc = (format: string) => ({
      storage: { format, suffix: "case" },
      ids: MONTHLY,
      fields: { name: { type: "string" }, date: { type: "date" } },
    })
    declare(fx, "csv", T, desc("csv"))
    const dir = path.join(fx.root, "data", T)
    fs.mkdirSync(path.join(dir, "mon"), { recursive: true })
    fs.writeFileSync(path.join(dir, "Mon.case.csv"), "id,name\na,mark-1\n")
    fs.writeFileSync(path.join(dir, "mon", "b.case.yaml"), "name: mark-2\n")
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "cased"])
    const dry = dryRun(fx, T)
    assert.equal(dry.code, 1)
    assert.deepEqual(dry.plan.problems, [`${T}: cannot be carried — file names that differ only in letter case: 2`])
    assert.notEqual(fx.dt("relocate", T).code, 0)
    assert.ok(fs.existsSync(path.join(dir, "mon", "b.case.yaml")), "nothing was moved")
  })

  test("a row file not in canonical form is rewritten canonical, and nothing else changes", () => {
    const fx = seeded()
    declare(fx, "csv")
    relocate(fx)
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "rows"])
    const f = csvOf(fx, "2026-04")
    const d = fx.store.descriptor(E)
    const lines = fs.readFileSync(f, "utf8").trimEnd().split("\n")
    fs.writeFileSync(f, [lines[0], ...lines.slice(1).reverse()].join("\r\n")) // rows reversed, CRLF, no final newline
    fx.git(["commit", "-qam", "hand edit"])
    const m = manifest(fx, "csv")
    const dry = dryRun(fx)
    assert.equal(dry.code, 0, dry.stderr)
    assert.ok(dry.plan.moves.length > 0)
    assert.ok(dry.plan.moves.every(x => x.why === "canonical" && x.from === f))
    relocate(fx)
    assert.ok(isCanonical(fs.readFileSync(f, "utf8"), columnsOf(d)))
    assert.deepEqual(manifest(fx, "csv"), m)
    assert.match(fx.dt("relocate", E).stdout, /nothing to relocate/)
  })

  test("a file it must write holding a pending row it does not write refuses it, nothing written", () => {
    const fx = seeded()
    declare(fx, "csv")
    assert.equal(fx.dt("add", E, "--name", "pending-1", "--date", "2026-03-04").code, 0)
    const f = csvOf(fx, "2026-03")
    const text = fs.readFileSync(f, "utf8")
    const r = fx.dt("relocate", E)
    assert.notEqual(r.code, 0)
    assert.match(r.stderr, /2026-03\.entry\.csv also holds pending rows this command does not publish/)
    assert.equal(fs.readFileSync(f, "utf8"), text)
    assert.ok(fs.existsSync(yamlOf(fx, idOf(3))), "nothing was moved")
    assert.ok(!fs.existsSync(csvOf(fx, "2026-01")))
  })
})

describe("relocate: a kill between two file writes", () => {
  const forms = (fx: Fixture) => {
    const rows = new Set(readAs(new Store(fx.ws), E, ["csv"]).keys())
    for (let i = 1; i <= N; i++) {
      const asFile = fs.existsSync(yamlOf(fx, idOf(i)))
      assert.ok(asFile !== rows.has(idOf(i)), `${idOf(i)} is in ${asFile ? "both forms" : "neither form"}`)
    }
  }

  test("files → rows, killed before the second file: each record in one form; again finishes", () => {
    const fx = seeded()
    const m0 = manifest(fx, "yaml")
    declare(fx, "csv")
    const before = gitPaths(fx)
    const k = dtKilled(fx, "before:2026-02.entry.csv", "relocate", E)
    assert.equal(k.code, 9, k.stderr)
    assert.ok(fs.existsSync(csvOf(fx, "2026-01")) && !fs.existsSync(csvOf(fx, "2026-02")))
    forms(fx)
    dropLock(fx)
    relocate(fx)
    forms(fx)
    // the rows, and the temp file the kill left, are all that is new: no sidecar, index or manifest
    for (const m of MONTHS.slice(1)) assert.ok(!fs.existsSync(path.join(fx.root, "data", E, m)), `${m}/ is gone`)
    onlyRows(fx, before, { [E]: "entry" }, [], /^\.2026-02\.entry\.csv\.tmp-\d+$/)
    assert.deepEqual(manifest(fx, "csv"), m0)
  })

  test("rows → files, killed before the second container's first file: each record in one form; again finishes", () => {
    const fx = seeded()
    declare(fx, "csv")
    relocate(fx)
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "rows"])
    const m = manifest(fx, "csv")
    declare(fx, "yaml")
    const k = dtKilled(fx, "before:e0002.entry.yaml", "relocate", E)
    assert.equal(k.code, 9, k.stderr)
    assert.ok(!fs.existsSync(csvOf(fx, "2026-01")) && fs.existsSync(csvOf(fx, "2026-02")))
    forms(fx)
    dropLock(fx)
    for (const f of fs.readdirSync(path.join(fx.root, "data", E, "2026-02")))
      fs.rmSync(path.join(fx.root, "data", E, "2026-02", f)) // the temp file
    relocate(fx)
    forms(fx)
    assert.deepEqual(manifest(fx, "yaml"), m)
  })
})

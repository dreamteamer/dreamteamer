// Tier 2 — `dt check`, `relations rebuild` and `dt exports` on a row collection (`storage.format: csv`).
// A row's violation names its file, its line and its id; a file that will not decode is one violation
// naming the line; a file that is not canonical, or past 2,000 rows or 256 KB, is a warning; a `.csv`
// that is not a row file is a stray. Two ids holding equal rows — a rename killed part-way, or two
// records added with equal values — are a warning naming both readings and what references each, and
// prescribing no removal. Rebuild writes each file once, exports reads each once. Generated data only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { seedOnce, workspace, dt } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { dropLock, dtKilled, gitPaths, onlyRows } from "../helpers/rows.ts"
import { Store } from "../../src/store/Store.ts"
import { storageOf } from "../../src/record/storageOf.ts"
import { rewriteRows, rowStats } from "../../src/store/lib/rowFile.ts"
import { columnsOf, encodeRows } from "../../src/record/rowsCsv.ts"
import { planExports } from "../../src/exports/planExports.ts"
import { serializeExports } from "../../src/exports/serializeExports.ts"
import { relationsCommand } from "../../src/commands/relationsCommand.ts"
import { emptyPackageCollections } from "../../src/compile/lib/emptyPackageCollections.ts"

const E = "ledger/entries"
const P = "ledger/papers"
const T = "ledger/tags"
const MONTHLY = { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" }
const ROWS = { [E]: "entry", [P]: "paper", [T]: "tag" }
const LEDGER = {
  [P]: {
    storage: { format: "csv" },
    ids: MONTHLY,
    fields: {
      name: { type: "string", required: true },
      date: { type: "date", required: true },
      entries: { type: E, many: true, mirror_of: "papers" },
    },
  },
  [E]: {
    storage: { format: "csv" },
    ids: MONTHLY,
    fields: {
      name: { type: "string", required: true },
      date: { type: "date", required: true },
      amount: { type: "string", required: true, pattern: "^-?\\d+\\.\\d{2}$" },
      papers: { type: P, many: true },
      pair: { type: E },
      memo: { type: "string" },
      tags: { type: T, many: true, mirror_of: "entry" },
    },
  },
  [T]: {
    storage: { format: "csv" },
    ids: MONTHLY,
    fields: {
      name: { type: "string", required: true },
      date: { type: "date", required: true },
      entry: { type: E, on_delete: "set-null" },
    },
  },
  notes: {
    storage: { format: "yaml" },
    ids: { from: "{{ name | slug }}" },
    fields: { name: { type: "string", required: true }, entry: { type: E } },
  },
}
const seeded = seedOnce(() => {
  const fx = workspace({ namespaces: ["ledger"], collections: LEDGER })
  const s = fx.store
  for (const m of ["03", "04"]) s.add(P, { name: "p", date: `2026-${m}-01` })
  for (let i = 1; i <= 6; i++) {
    const m = i <= 4 ? "03" : "04"
    s.add(E, { name: `e${i}`, date: `2026-${m}-1${i}`, amount: `${i}.00`, papers: [`${P}/2026-${m}/p`] })
  }
  s.set(E, "2026-04/e6", { pair: `${E}/2026-03/e1` })
  s.add("notes", { name: "n1", entry: `${E}/2026-03/e1` })
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "seed"])
  return fx
})
const full = (): Fixture & { before: Set<string> } => {
  const fx = seeded()
  return Object.assign(fx, { before: gitPaths(fx) })
}
const file = (fx: Fixture, c: string, container: string) => path.join(fx.root, "data", c, `${container}.${ROWS[c]}.csv`)
const rel = (fx: Fixture, f: string) => path.relative(fx.root, f)
/** Replace text in the line of row `local`, as a hand edit or a merge would. */
const editRow = (f: string, local: string, from: string | RegExp, to: string) => {
  const lines = fs.readFileSync(f, "utf8").split("\n")
  const at = lines.findIndex(l => l.startsWith(`${local},`))
  assert.ok(at > 0, `${local} is in ${f}`)
  lines[at] = lines[at].replace(from, to)
  fs.writeFileSync(f, lines.join("\n"))
}
const check = (fx: Fixture) => fx.dt("check")
const clean = (fx: Fixture & { before: Set<string> }, leftover?: RegExp) =>
  onlyRows(fx, fx.before, ROWS, ["notes"], leftover)

describe("check on rows: every violation names file, line and id", () => {
  test("a clean ledger is clean, and counts its rows as records", () => {
    const fx = full()
    const r = check(fx)
    assert.equal(r.code, 0, r.stdout)
    assert.match(r.stdout, /✔ 0 violations \(\d+ records/)
  })

  test("a value its field refuses, and a dangling reference, are named at <file>:<line> (<id>)", () => {
    const fx = full()
    const f = file(fx, E, "2026-03")
    editRow(f, "e2", ",2.00,", ",2.0,")
    editRow(f, "e3", "2026-03/p", "2026-03/zz")
    const r = check(fx)
    assert.equal(r.code, 1, r.stdout)
    const at = (line: number, id: string) => `✖ ${rel(fx, f)}:${line} (${id})`
    assert.match(r.stdout, new RegExp(`${esc(at(3, "2026-03/e2"))}\\n\\s+field amount: "2\\.0" must match pattern`))
    assert.match(
      r.stdout,
      new RegExp(`${esc(at(4, "2026-03/e3"))}\\n(\\s+.*\\n)*?\\s+papers: dangling reference "${P}/2026-03/zz"`)
    )
  })

  for (const [what, edit, says] of [
    [
      "the same local id twice in one file",
      (f: string) => fs.appendFileSync(f, fs.readFileSync(f, "utf8").split("\n")[2] + "\n"),
      /cannot be read — line 6: duplicate id e2/,
    ],
    [
      "a cell its column cannot read",
      (f: string) => editRow(f, "e2", `[""${P}`, `[oops""${P}`),
      /cannot be read — line 3 \(e2\): field papers is json but the cell reads/,
    ],
    [
      "conflict markers",
      (f: string) => {
        const lines = fs.readFileSync(f, "utf8").split("\n")
        lines.splice(2, 1, "<<<<<<< ours", lines[2], "=======", lines[2].replace("2.00", "2.50"), ">>>>>>> theirs")
        fs.writeFileSync(f, lines.join("\n"))
      },
      /cannot be read — line 3: an unresolved merge conflict — keep one side of each marked block and remove the marker lines/,
    ],
  ] as const)
    test(`${what} is one violation naming the file and the line`, () => {
      const fx = full()
      const f = file(fx, E, "2026-03")
      edit(f)
      const r = check(fx)
      assert.equal(r.code, 1, r.stdout)
      assert.match(r.stdout, new RegExp(`✖ ${esc(rel(fx, f))}\\n\\s+${says.source}`))
      // a reader other than check names the file and the line too
      assert.throws(() => new Store({ root: fx.root }).read(E, "2026-03/e1"), /2026-03\.entry\.csv: line \d+/)
    })

  test("a file that is not canonical is a warning naming dt relocate; it is still read", () => {
    const fx = full()
    const f = file(fx, E, "2026-03")
    const lines = fs.readFileSync(f, "utf8").split("\n")
    ;[lines[1], lines[2]] = [lines[2], lines[1]] // rows out of id order
    fs.writeFileSync(f, lines.join("\n"))
    const r = check(fx)
    assert.equal(r.code, 0, r.stdout)
    assert.match(
      r.stdout,
      new RegExp(`^⚠ ${esc(rel(fx, f))} — not in canonical form: dreamteamer relocate ${E} rewrites it$`, "m")
    )
  })

  test("a file past 2,000 rows, and one past 256 KB, is a warning naming the file", () => {
    const fx = full()
    const s = new Store({ root: fx.root })
    const many = file(fx, T, "2026-01")
    fs.mkdirSync(path.dirname(many), { recursive: true })
    const rows = Array.from({ length: 2001 }, (_, i) => ({ id: `t${i}`, fields: { name: "t", date: "2026-01-01" } }))
    fs.writeFileSync(many, encodeRows(columnsOf(s.descriptor(T)), rows))
    const big = file(fx, E, "2026-02")
    const memo = "x".repeat(140 * 1024)
    const two = ["a", "b"].map(id => ({ id, fields: { name: id, date: "2026-02-01", amount: "1.00", memo } }))
    fs.writeFileSync(big, encodeRows(columnsOf(s.descriptor(E)), two))
    const r = check(fx)
    assert.equal(r.code, 0, r.stdout)
    assert.match(r.stdout, new RegExp(`^⚠ ${esc(rel(fx, many))} — 2001 rows, \\d+ KB: past 2,000 rows or 256 KB`, "m"))
    assert.match(r.stdout, new RegExp(`^⚠ ${esc(rel(fx, big))} — 2 rows, 281 KB: past 2,000 rows or 256 KB`, "m"))
  })

  test("a .csv in the folder that is not a row file is a stray, named as such", () => {
    const fx = full()
    fs.writeFileSync(path.join(fx.root, "data", E, "export.csv"), "a,b\n1,2\n")
    const r = check(fx)
    assert.equal(r.code, 0, r.stdout)
    assert.match(
      r.stdout,
      new RegExp(
        `^⚠ data/${esc(E)}/export\\.csv — unrecognized file in ${esc(E)} folder \\(not a row file: ${esc(E)} keeps rows in <file>\\.entry\\.csv\\)$`,
        "m"
      )
    )
  })

  test("a record kept in the other format is named, with the relocate that finishes the change", () => {
    const fx = full()
    const yaml = path.join(fx.root, "data", E, "2026-05", "e9.entry.yaml")
    fs.mkdirSync(path.dirname(yaml), { recursive: true })
    fs.writeFileSync(yaml, "name: e9\n")
    const suffix = storageOf(fx.store.descriptor("notes")).suffix
    fs.writeFileSync(path.join(fx.root, "data", "notes", `2026-05.${suffix}.csv`), "id,name\nn9,n9\n")
    const r = check(fx)
    assert.equal(r.code, 0, r.stdout)
    for (const [c, f] of [
      [E, `data/${E}/2026-05/e9.entry.yaml`],
      ["notes", `data/notes/2026-05.${suffix}.csv`],
    ])
      assert.match(
        r.stdout,
        new RegExp(
          `^⚠ ${esc(f)} — unrecognized file in ${esc(c)} folder \\(kept in the other format — run: dreamteamer relocate ${esc(c)}\\)$`,
          "m"
        )
      )
  })

  test("a row file whose collection is gone is unread data, warned about while the workspace keeps rows", () => {
    const fields = { name: LEDGER[T].fields.name, date: LEDGER[T].fields.date }
    const fx = workspace({
      namespaces: ["ledger"],
      // a `.csv` is record data only where some collection keeps rows (check-unread-data: none, no warning)
      collections: { [T]: { ...LEDGER[T], fields }, keep: { ...LEDGER[T], fields } },
      records: { [T]: [{ name: "t1", date: "2026-03-02" }] },
    })
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "seed"])
    const rm = fx.dt("rm", `collections/${T}`, "--force")
    assert.equal(rm.code, 0, rm.stderr)
    const r = check(fx)
    assert.match(r.stdout, /⚠ data\/ledger\/ — 1 record file no collection here reads \(tags\/2026-03\.tag\.csv\)/)
  })
})

test("compile's listing judges a package's row collection by its file names, reading no row", () => {
  const fx = workspace({ compile: false })
  const y =
    "name: probe-rows\nstorage:\n  repo: .\n  format: csv\n  path: data/probe-rows\n  suffix: row\ncompiled:\n  module: racks\n"
  const entries = new Map([["collections/probe-rows.collection.yaml", { sources: [], bytes: Buffer.from(y) }]])
  const modules = [{ id: "racks", location: "node_modules" }] as any
  assert.deepEqual([...emptyPackageCollections(fx.root, entries as any, modules)], ["probe-rows"], "empty: named")
  fs.mkdirSync(path.join(fx.root, "data", "probe-rows"))
  fs.writeFileSync(path.join(fx.root, "data", "probe-rows", "2026-03.row.csv"), 'id,"unterminated\n')
  const opened = rowStats().opens
  assert.deepEqual([...emptyPackageCollections(fx.root, entries as any, modules)], [], "it holds a row file")
  assert.equal(rowStats().opens, opened, "and no row file was read")
})

describe("an interrupted rename: check names the two ids and what references each", () => {
  // the three writes of a rename to another file: the insert into May, the references, the removal from March
  for (const [step, at, copy] of [
    ["insert", "after:2026-05.entry.csv", "2026-05/e1"],
    ["the reference rewrite", "before:2026-03.entry.csv", "2026-03/e1"],
  ]) {
    test(`killed after ${step}: check names ${copy} as referenced by nothing, and is clean after its dt rm`, () => {
      const fx = full()
      const r = dtKilled(fx, at, "rename", `${E}/2026-03/e1`, "2026-05/e1")
      assert.equal(r.code, 9, r.stderr)
      dropLock(fx)
      const stale = check(fx)
      assert.equal(stale.code, 1, stale.stdout)
      assert.match(
        stale.stdout,
        new RegExp(
          `entries: stale — ${esc(E)}/2026-0[35]/e1 and ${esc(E)}/2026-0[35]/e1 hold equal rows: .*the copies an interrupted rename leaves.* nothing references ${esc(`${E}/${copy}`)}(;|$)`,
          "m"
        )
      )
      assert.doesNotMatch(stale.stdout, /relations rebuild/)
      clean(fx, /^\.2026-03\.entry\.csv\.tmp-\d+$/)
      const rm = fx.dt("rm", `${E}/${copy}`)
      assert.equal(rm.code, 0, rm.stderr)
      const after = check(fx)
      assert.equal(after.code, 0, after.stdout)
    })
  }
})

test("a killed rename of a row no inverse field joins: check names the two ids and both readings", () => {
  const fx = full()
  fx.store.add(T, { name: "t1", date: "2026-03-02" })
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "tag"])
  assert.equal(dtKilled(fx, "after:2026-05.tag.csv", "rename", `${T}/2026-03/t1`, "2026-05/t1").code, 9)
  dropLock(fx)
  const out = check(fx).stdout
  assert.match(out, new RegExp(`${T}/2026-03/t1 and ${T}/2026-05/t1 hold equal rows`))
  assert.match(out, /need nothing, or the copies an interrupted rename leaves/)
})

test("two rows added with equal values and one created: a warning with both readings, no removal prescribed, what references each; exit 0", () => {
  const fx = full()
  for (const id of ["2026-04/ea", "2026-04/eb"])
    fx.store.add(E, { name: "e9", date: "2026-04-20", amount: "9.00" }, { id })
  const s = new Store({ root: fx.root })
  const created = s.read(E, "2026-04/ea").fields.created
  rewriteRows(s.descriptor(E), file(fx, E, "2026-04"), f => (f.name === "e9" ? { ...f, created } : f))
  for (const n of ["n8", "n9"]) fx.store.add("notes", { name: n })
  const alone = check(fx)
  assert.equal(alone.code, 0, alone.stdout)
  assert.match(
    alone.stdout,
    new RegExp(
      `⚠ ${esc(E)}/2026-04/ea and ${esc(E)}/2026-04/eb hold equal rows: two records added together with equal values, which need nothing, or the copies`
    )
  )
  assert.match(
    alone.stdout,
    new RegExp(`nothing references ${esc(E)}/2026-04/ea; nothing references ${esc(E)}/2026-04/eb`)
  )
  assert.doesNotMatch(alone.stdout, /Remove the copy|dreamteamer rm ledger/)
  fx.store.set("notes", "n8", { entry: `${E}/2026-04/ea` })
  fx.store.set("notes", "n9", { entry: `${E}/2026-04/eb` })
  const both = check(fx)
  assert.equal(both.code, 0, both.stdout)
  assert.match(
    both.stdout,
    new RegExp(`${esc(E)}/2026-04/ea is referenced by \\S*n8\\S*; ${esc(E)}/2026-04/eb is referenced by \\S*n9`)
  )
})

test("inverse fields stay consistent through add, set, rename, set-null and rm on rows: check is clean after each", () => {
  const fx = full()
  const steps: [string, () => void][] = [
    ["add", () => fx.store.add(E, { name: "e7", date: "2026-04-20", amount: "7.00", papers: [`${P}/2026-04/p`] })],
    ["set", () => fx.store.set(E, "2026-04/e7", { papers: [`${P}/2026-03/p`] })],
    ["add a tag naming it", () => fx.store.add(T, { name: "t1", date: "2026-04-02", entry: `${E}/2026-04/e7` })],
    ["rename", () => assert.equal(fx.dt("rename", `${E}/2026-04/e7`, "2026-03/e7").code, 0)],
    ["rm (the tag's entry is set to null)", () => assert.equal(fx.dt("rm", `${E}/2026-03/e7`).code, 0)],
  ]
  for (const [what, run] of steps) {
    run()
    fx.store = new Store({ root: fx.root })
    const r = check(fx)
    assert.equal(r.code, 0, `after ${what}: ${r.stdout}`)
  }
  assert.equal(fx.store.read(T, "2026-04/t1").fields.entry, undefined, "set-null")
  clean(fx)
})

test("relations rebuild writes each row file once, and repairs what check calls stale", async () => {
  const fx = full()
  const s = new Store({ root: fx.root })
  // the inverse lists emptied behind the engine's back
  for (const m of ["03", "04"]) rewriteRows(s.descriptor(P), file(fx, P, `2026-${m}`), ({ entries: _, ...f }) => f)
  assert.match(check(fx).stdout, /entries: stale — run: dreamteamer relations rebuild ledger\/papers/)
  const renamed: string[] = []
  const [real, log, cwd] = [fs.renameSync, console.log, process.cwd()]
  fs.renameSync = ((from, to) => {
    renamed.push(path.basename(String(to)))
    return real(from, to)
  }) as typeof fs.renameSync
  console.log = () => {}
  process.chdir(fx.root)
  try {
    assert.equal(await relationsCommand(["rebuild", P]), 0)
  } finally {
    fs.renameSync = real
    console.log = log
    process.chdir(cwd)
  }
  assert.deepEqual(renamed.sort(), ["2026-03.paper.csv", "2026-04.paper.csv"])
  const r = check(fx)
  assert.equal(r.code, 0, r.stdout)
  clean(fx)
})

describe("exports reads rows: a reference from a row to a record another workspace holds", () => {
  const PEOPLE = {
    storage: { format: "csv" },
    ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
    fields: { name: { type: "string", required: true }, date: { type: "date", required: true } },
  }
  const named = (fx: Fixture, name: string) => {
    const p = path.join(fx.root, "package.json")
    fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, "utf8")), name }, null, "\t") + "\n")
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", name])
    assert.equal(fx.dt("compile").code, 0)
  }
  test("the manifest entry a row names is kept, and dropped once no row names it; each file is read once", () => {
    // the holder: a workspace whose people are rows
    const far = workspace({ namespaces: ["ledger"], collections: { people: PEOPLE } })
    far.store.add("people", { name: "eli", date: "2026-03-01" })
    named(far, "far-pkg")
    assert.equal(dt(far.root, "get", "people/2026-03/eli").code, 0)
    // the referrer: rows here name far's eli, and its manifest vouches for the id
    const w = workspace({
      namespaces: ["ledger"],
      collections: {
        people: PEOPLE,
        [T]: {
          ...LEDGER[T],
          fields: { name: LEDGER[T].fields.name, date: LEDGER[T].fields.date, who: { type: "people" } },
        },
      },
    })
    named(w, "w-pkg")
    fs.writeFileSync(
      path.join(w.root, "dreamteamer-exports.json"),
      serializeExports({ people: { "2026-03/eli": { label: "Eli", from: "far-pkg" } } })
    )
    const s = new Store({ root: w.root })
    s.add(T, { name: "t1", date: "2026-03-02", who: "people/2026-03/eli" })
    s.add(T, { name: "t2", date: "2026-04-02" })
    const vouched = dt(w.root, "check")
    assert.equal(vouched.code, 0, vouched.stdout)
    assert.match(vouched.stdout, /1 reference to 1 record outside this workspace.*\(people\/2026-03\/eli\)/)
    const opened = rowStats().opens
    const plan = planExports(new Store({ root: w.root }))
    assert.equal(rowStats().opens - opened, 2, "each row file once: 2026-03 and 2026-04")
    assert.deepEqual(plan.changes, [], "the entry a row names is kept")
    new Store({ root: w.root }).set(T, "2026-03/t1", { who: null })
    assert.deepEqual(
      planExports(new Store({ root: w.root })).changes.map(c => [c.ref, c.kind, c.why]),
      [["people/2026-03/eli", "drop", "no record references it"]]
    )
  })
})

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

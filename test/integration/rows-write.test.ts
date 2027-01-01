// Tier 2 — writing a row collection (`storage.format: csv`): add, set, rm, setMany, the inverse-field
// pass, set-null and restrict on delete, `reorder --init`, and rename in three writes within a file
// and across files. A single-row write leaves its siblings' lines byte-identical, a refused or stale
// write leaves every file, and a process killed at any write step leaves each file old or new, whole.
// Generated data only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawn } from "node:child_process"
import { seedOnce, workspace, ENGINE_ROOT } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { dropLock, dtKilled, gitPaths, onlyRows } from "../helpers/rows.ts"
import { Store } from "../../src/store/Store.ts"
import { writeRow } from "../../src/store/lib/rowFile.ts"
import { recordsCommand } from "../../src/records/recordsCommand.ts"

const E = "ledger/entries"
const P = "ledger/papers"
const T = "ledger/tags"
const MONTHLY = { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" }
const ROWS = { [E]: "entry", [P]: "paper", [T]: "tag" }
const build = () => {
  const fx = workspace({
    namespaces: ["ledger"],
    collections: {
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
          rank: { type: "position" },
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
        fields: { name: { type: "string", required: true }, entry: { type: E }, see: { type: "notes" } },
      },
    },
  })
  const s = fx.store
  for (const m of ["03", "04"]) s.add(P, { name: "p", date: `2026-${m}-01` })
  for (let i = 1; i <= 6; i++) {
    const m = i <= 4 ? "03" : "04"
    s.add(E, { name: `e${i}`, date: `2026-${m}-1${i}`, amount: `${i}.00`, papers: [`${P}/2026-${m}/p`] })
  }
  s.set(E, "2026-04/e6", { pair: `${E}/2026-03/e1` })
  s.add("notes", { name: "n1", entry: `${E}/2026-03/e1` })
  return fx
}
const seeded = seedOnce(build)
/** A fresh copy of the seeded ledger, and what git saw in it before this test wrote anything. */
const full = (): Fixture & { before: Set<string> } => {
  const fx = seeded()
  return Object.assign(fx, { before: gitPaths(fx) })
}
const file = (fx: Fixture, c: string, container: string) => path.join(fx.root, "data", c, `${container}.${ROWS[c]}.csv`)
const bytes = (f: string) => fs.readFileSync(f, "utf8")
const lineOf = (f: string, local: string) =>
  bytes(f)
    .split("\n")
    .find(l => l.startsWith(local + ","))
const open = (fx: Fixture) => new Store({ root: fx.root })
const clean = (fx: Fixture & { before: Set<string> }, leftover?: RegExp) =>
  onlyRows(fx, fx.before, ROWS, ["notes"], leftover)
/** The temp file a killed write leaves beside the file it was replacing. */
const tempOf = (name: string) => new RegExp(`^\\.${name.replace(/\./g, "\\.")}\\.tmp-\\d+$`)

/** Every reference in the workspace names a record that exists. */
function everyRefResolves(fx: Fixture, why: string) {
  const s = open(fx)
  for (const c of [E, P, T, "notes"])
    for (const { fields } of s.readAll(c))
      for (const v of [
        fields.pair,
        fields.entry,
        ...((fields.papers as string[]) ?? []),
        ...((fields.entries as string[]) ?? []),
      ])
        if (typeof v === "string") {
          const [, coll, id] = /^(ledger\/\w+)\/(.+)$/.exec(v)
          assert.ok(s.has(coll, id), `${why}: ${v} resolves`)
        }
}

describe("single-row writes", () => {
  test("add, set and rm leave every sibling line byte-identical; a refused write leaves every file", () => {
    const fx = full()
    const f = file(fx, E, "2026-03")
    const was = Object.fromEntries(["e1", "e2", "e3", "e4"].map(id => [id, lineOf(f, id)]))
    fx.store.add(E, { name: "e0", date: "2026-03-09", amount: "0.50" })
    fx.store.set(E, "2026-03/e2", { memo: "changed, with a comma" })
    for (const id of ["e1", "e3", "e4"]) assert.equal(lineOf(f, id), was[id])
    fx.store.rm(E, "2026-03/e3")
    for (const id of ["e1", "e4"]) assert.equal(lineOf(f, id), was[id])
    assert.equal(open(fx).read(E, "2026-03/e0").fields.amount, "0.50")
    const files = [file(fx, E, "2026-03"), file(fx, P, "2026-03")]
    const kept = files.map(bytes)
    assert.throws(
      () => fx.store.add(E, { name: "bad", date: "2026-03-08", amount: "1.00", papers: [`${P}/2026-03/nope`] }),
      /dangling reference/
    )
    assert.throws(() => fx.store.set(E, "2026-03/e1", { amount: "not money" }), /pattern/)
    assert.throws(() => fx.store.add(E, { name: "e1", date: "2026-03-20", amount: "1.00" }), /already exists/)
    assert.deepEqual(files.map(bytes), kept)
    clean(fx)
  })

  test("a set based on a row another process has since changed is refused, and that process's row stays", () => {
    const fx = full()
    const s = open(fx)
    const d = s.descriptor(E)
    const f = file(fx, E, "2026-03")
    const lock = s.withWriteLock.bind(s)
    // the other process writes between this one's read and its lock
    s.withWriteLock = fn => {
      writeRow(d, f, "2026-03/e2", { ...open(fx).read(E, "2026-03/e2").fields, memo: "theirs" })
      return lock(fn)
    }
    assert.throws(
      () => s.set(E, "2026-03/e2", { memo: "mine" }),
      /changed on disk since it was read — nothing was written/
    )
    assert.equal(open(fx).read(E, "2026-03/e2").fields.memo, "theirs")
    clean(fx)
  })

  test("a second add of one id in one file is refused; the same local id in another file is another record", () => {
    const fx = full()
    assert.throws(
      () => fx.store.add(E, { name: "e2", date: "2026-03-28", amount: "1.00" }),
      /ledger\/entries\/2026-03\/e2 already exists — nothing was written/
    )
    fx.store.add(E, { name: "e2", date: "2026-07-01", amount: "7.00" })
    assert.equal(open(fx).read(E, "2026-07/e2").fields.amount, "7.00")
    assert.equal(open(fx).read(E, "2026-03/e2").fields.amount, "2.00")
    clean(fx)
  })

  test("editing a row's date moves nothing and changes no id", () => {
    const fx = full()
    const april = bytes(file(fx, E, "2026-04"))
    fx.store.set(E, "2026-03/e1", { date: "2026-04-15" })
    const s = open(fx)
    assert.equal(s.read(E, "2026-03/e1").fields.date, "2026-04-15")
    assert.equal(s.has(E, "2026-04/e1"), false)
    assert.equal(bytes(file(fx, E, "2026-04")), april)
    clean(fx)
  })

  test("the file stays, as its header line, when its last row goes", () => {
    const fx = full()
    fx.store.add(E, { name: "solo", date: "2026-08-01", amount: "1.00" })
    open(fx).rm(E, "2026-08/solo")
    assert.equal(bytes(file(fx, E, "2026-08")), "id,created,name,date,amount,papers,pair,memo,rank,tags\n")
    assert.equal(open(fx).has(E, "2026-08/solo"), false)
    clean(fx)
  })

  test("the same rows written in any order, by add, set or setMany, give byte-identical files", () => {
    const [a, b] = [full(), full()]
    // `created` is the clock at each add: the one cell two runs cannot share
    const unstamped = (f: string) => bytes(f).replace(/,\d{4}-\d\d-\d\dT[\d:]+[+-]\d\d:\d\d,/g, ",<created>,")
    for (const [fx, order] of [
      [a, [1, 2, 3]],
      [b, [3, 1, 2]],
    ] as const)
      for (const i of order) fx.store.add(E, { name: `z${i}`, date: `2026-09-0${i}`, amount: `${i}.00` })
    assert.equal(unstamped(file(a, E, "2026-09")), unstamped(file(b, E, "2026-09")))
    a.store.set(E, "2026-09/z1", { memo: "one" })
    a.store.set(E, "2026-09/z3", { memo: "three" })
    b.store.setMany(
      E,
      new Map([
        ["2026-09/z3", { memo: "three" }],
        ["2026-09/z1", { memo: "one" }],
      ])
    )
    assert.equal(unstamped(file(a, E, "2026-09")), unstamped(file(b, E, "2026-09")))
    clean(a)
    clean(b)
  })
})

describe("ids on add", () => {
  test("dt add names the new row's id after its file: the file name alone does not spell it", () => {
    const fx = full()
    const r = fx.dt("add", E, "--name", "Fresh Row", "--date", "2026-09-04", "--amount", "1.00")
    assert.equal(r.code, 0, r.stderr)
    assert.match(r.stdout, new RegExp(`data/${E}/2026-09\\.entry\\.csv — ${E}/2026-09/fresh-row$`, "m"))
  })

  test("an id that names no file is refused with the id rule, and nothing is written", () => {
    const fx = full()
    assert.throws(
      () => fx.store.add(E, { name: "x", date: "2026-03-01", amount: "1.00" }, { id: "solo" }),
      /a row's id is <file>\/<row> — "solo" names no file to keep it in/
    )
    assert.throws(
      () => fx.store.add(E, { name: "x", date: "2026-09-01", amount: "1.00" }, { id: "2026-09/=======" }),
      /cannot start a row/
    )
    assert.throws(
      () => fx.store.add(E, { name: "x", date: "2026-09-01", amount: "1.00" }, { id: ".hid/a" }),
      /may not start with a dot/
    )
    assert.equal(fs.existsSync(file(fx, E, "2026-09")), false)
    clean(fx)
  })

  test("a container differing only in letter case from a file in the listing is refused, whatever the file system", () => {
    const fx = full()
    fx.store.add(E, { name: "a", date: "2026-09-01", amount: "1.00" }, { id: "low/a" })
    assert.throws(
      () => fx.store.add(E, { name: "b", date: "2026-09-01", amount: "1.00" }, { id: "LOW/b" }),
      /low\.entry\.csv differs from LOW\.entry\.csv only in letter case — nothing was written/
    )
    assert.deepEqual(
      fs.readdirSync(path.join(fx.root, "data", E)).filter(n => /^low/i.test(n)),
      ["low.entry.csv"]
    )
    assert.equal(open(fx).has(E, "LOW/b"), false)
    clean(fx)
  })
})

describe("processes at once", () => {
  const worker = path.join(ENGINE_ROOT, "test", "helpers", "rowsAddWorker.ts")
  const run = (fx: Fixture, jobs: [ids: string[], month: string][]) =>
    Promise.all(
      jobs.map(
        ([ids, m]) =>
          new Promise<string>(resolve => {
            let out = ""
            const fields = JSON.stringify({ name: `by ${m}`, date: `2026-${m}-10`, amount: "1.00" })
            const p = spawn(process.execPath, [worker, fx.root, E, ids.join(","), fields])
            p.stdout.on("data", d => (out += d))
            p.on("exit", () => resolve(out))
          })
      )
    ).then(o => o.join("").trim().split("\n"))

  test("four processes adding different rows to one file: every row is there, none lost", async () => {
    const fx = full()
    const out = await run(
      fx,
      [0, 1, 2, 3].map(w => [Array.from({ length: 8 }, (_, i) => `2026-10/w${w}-${i}`), "10"])
    )
    assert.deepEqual(
      out.filter(l => !l.endsWith(" won")),
      []
    )
    const ids = [...open(fx).readAll(E, { within: "2026-10/" })].map(r => r.id)
    assert.equal(ids.length, 32)
    clean(fx)
  })

  test("processes racing one id into one file give one row; the same local id in other files is legal", async () => {
    const fx = full()
    const ids = Array.from({ length: 8 }, (_, i) => `c-${i}`)
    const same = await run(
      fx,
      [0, 1, 2, 3].map(() => [ids.map(i => `2026-11/${i}`), "11"])
    )
    assert.deepEqual(
      same.filter(l => l.includes("error:")),
      []
    )
    for (const id of ids) assert.equal(same.filter(l => l === `2026-11/${id} won`).length, 1, id)
    const other = await run(fx, [
      [ids.map(i => `2026-12/${i}`), "12"],
      [ids.map(i => `2025-12/${i}`), "12"],
    ])
    assert.equal(other.filter(l => l.endsWith(" won")).length, 16)
    clean(fx)
  })
})

describe("references and inverse fields", () => {
  test("an inverse field on a row follows add, set, rm and a rename to another file", () => {
    const fx = full()
    const s = fx.store
    const march = () => open(fx).read(P, "2026-03/p").fields.entries
    assert.deepEqual(
      march(),
      [1, 2, 3, 4].map(i => `${E}/2026-03/e${i}`)
    )
    s.add(E, { name: "e7", date: "2026-03-17", amount: "7.00", papers: [`${P}/2026-03/p`] })
    assert.ok((march() as string[]).includes(`${E}/2026-03/e7`), "add attaches")
    s.set(E, "2026-03/e2", { papers: [`${P}/2026-04/p`] })
    assert.ok(!(march() as string[]).includes(`${E}/2026-03/e2`), "set detaches")
    assert.ok((open(fx).read(P, "2026-04/p").fields.entries as string[]).includes(`${E}/2026-03/e2`), "and attaches")
    s.rm(E, "2026-03/e3")
    assert.ok(!(march() as string[]).includes(`${E}/2026-03/e3`), "rm detaches")
    open(fx).rename(E, "2026-03/e1", "2026-05/e1")
    assert.deepEqual((march() as string[]).sort(), [`${E}/2026-03/e4`, `${E}/2026-03/e7`, `${E}/2026-05/e1`])
    assert.equal(open(fx).read(E, "2026-04/e6").fields.pair, `${E}/2026-05/e1`, "a row in another file follows")
    assert.equal(open(fx).read("notes", "n1").fields.entry, `${E}/2026-05/e1`, "a YAML record follows")
    everyRefResolves(fx, "after the rename")
    clean(fx)
  })

  test("rm: set-null clears a row's cell, siblings untouched; restrict refuses, naming the rows by id", () => {
    const fx = full()
    const s = fx.store
    s.add(T, { name: "t1", date: "2026-03-01", entry: `${E}/2026-03/e4` })
    s.add(T, { name: "t2", date: "2026-03-02", entry: `${E}/2026-03/e2` })
    const t2 = lineOf(file(fx, T, "2026-03"), "t2")
    s.rm(E, "2026-03/e4")
    assert.equal(open(fx).read(T, "2026-03/t1").fields.entry, undefined)
    assert.equal(lineOf(file(fx, T, "2026-03"), "t2"), t2)
    // two rows of ONE file name e1, beside the YAML note: each row is named, and counted
    s.set(E, "2026-04/e5", { pair: `${E}/2026-03/e1` })
    const kept = [file(fx, E, "2026-03"), file(fx, E, "2026-04"), file(fx, P, "2026-03")].map(bytes)
    // the March paper's row is the inverse field the rm detaches: found by the scan, not a refusal
    assert.deepEqual(s.findInboundRefs(`${E}/2026-03/e1`).sort(), [
      "data/notes/n1.note.yaml",
      `${E}/2026-04/e5`,
      `${E}/2026-04/e6`,
      `${P}/2026-03/p`,
    ])
    assert.throws(
      () => s.rm(E, "2026-03/e1"),
      (e: Error) =>
        e.message ===
        `${E}/2026-03/e1 is referenced by:\n  ${E}/2026-04/e5\n  ${E}/2026-04/e6\n  data/notes/n1.note.yaml\nfix the references or pass --force. nothing was removed.`
    )
    assert.deepEqual([file(fx, E, "2026-03"), file(fx, E, "2026-04"), file(fx, P, "2026-03")].map(bytes), kept)
    clean(fx)
  })

  test("a rename within one file: a self-reference and a mutual pair follow", () => {
    const fx = full()
    const s = fx.store
    s.set(E, "2026-03/e2", { pair: `${E}/2026-03/e2` })
    s.set(E, "2026-03/e3", { pair: `${E}/2026-03/e4` })
    s.set(E, "2026-03/e4", { pair: `${E}/2026-03/e3` })
    open(fx).rename(E, "2026-03/e2", "2026-03/e2b")
    open(fx).rename(E, "2026-03/e3", "2026-03/e3b")
    const t = open(fx)
    assert.equal(t.read(E, "2026-03/e2b").fields.pair, `${E}/2026-03/e2b`)
    assert.equal(t.read(E, "2026-03/e4").fields.pair, `${E}/2026-03/e3b`)
    assert.equal(t.read(E, "2026-03/e3b").fields.pair, `${E}/2026-03/e4`)
    assert.equal(t.has(E, "2026-03/e2"), false)
    assert.equal(t.has(E, "2026-03/e3"), false)
    assert.ok((t.read(P, "2026-03/p").fields.entries as string[]).includes(`${E}/2026-03/e3b`))
    everyRefResolves(fx, "after renames in one file")
    clean(fx)
  })

  test("a rename in a row file rewrites reference and JSON cells only; a free-text cell is left and counted", () => {
    const fx = full()
    fx.store.set(E, "2026-04/e5", { memo: `see ${E}/2026-03/e1`, pair: `${E}/2026-03/e1` })
    const warned: string[] = []
    const warn = console.warn
    console.warn = (m: string) => void warned.push(m)
    let out
    try {
      out = open(fx).rename(E, "2026-03/e1", "2026-05/e1")
    } finally {
      console.warn = warn
    }
    const e5 = open(fx).read(E, "2026-04/e5").fields
    assert.equal(e5.pair, `${E}/2026-05/e1`)
    assert.equal(e5.memo, `see ${E}/2026-03/e1`)
    assert.equal(out.skipped, 1)
    assert.deepEqual(warned, [
      `⚠ ${E}/2026-04/e5: 1 occurrence(s) of ${E}/2026-03/e1 in a text cell left untouched — in a row only reference and JSON cells are rewritten`,
    ])
    // e5 and e6 (one file), and the March paper's JSON list, are rows; the note is a file
    assert.deepEqual([out.touched, out.rows], [1, 3])
    clean(fx)
  })

  test("the CLI counts rewritten rows as rows; a file collection's rm and rename messages are unchanged", () => {
    const fx = full()
    const r = fx.dt("rename", `${E}/2026-03/e1`, "2026-05/e1")
    assert.equal(r.code, 0, r.stderr)
    assert.match(r.stdout, /✔ rewrote 3 inbound reference\(s\) across 1 file\(s\) and 2 row\(s\)\n/)
    // a file collection: the same words as before row collections existed, byte for byte
    fx.store.add("notes", { name: "n2" })
    fx.store.add("notes", { name: "n3", see: "notes/n2" })
    const rm = fx.dt("rm", "notes/n2")
    assert.equal(rm.code, 1)
    assert.match(
      rm.stderr,
      /notes\/n2 is referenced by:\n {2}data\/notes\/n3\.note\.yaml\nfix the references or pass --force\. nothing was removed\./
    )
    const mv = fx.dt("rename", "notes/n2", "n4")
    assert.equal(mv.code, 0, mv.stderr)
    assert.match(mv.stdout, /renamed notes\/n2 → notes\/n4\n✔ rewrote 1 inbound reference\(s\) across 1 file\(s\)\n$/)
    clean(fx)
  })
})

describe("rename: refusals and ids", () => {
  test("a rename onto an id that holds a row is refused, even when the two rows are equal", () => {
    const fx = full()
    const d = fx.store.descriptor(E)
    writeRow(d, file(fx, E, "2026-05"), "2026-05/e1", open(fx).read(E, "2026-03/e1").fields)
    const kept = [file(fx, E, "2026-03"), file(fx, E, "2026-05")].map(bytes)
    assert.throws(
      () => open(fx).rename(E, "2026-03/e1", "2026-05/e1"),
      /ledger\/entries\/2026-05\/e1 already exists — nothing was renamed/
    )
    assert.throws(() => open(fx).rename(E, "2026-03/e1", "2026-03/e2"), /already exists — nothing was renamed/)
    assert.deepEqual([file(fx, E, "2026-03"), file(fx, E, "2026-05")].map(bytes), kept)
    clean(fx)
  })

  test("the id rules of add hold on rename: marker-like local id, dot container, no container, letter case", () => {
    const fx = full()
    fx.store.add(E, { name: "a", date: "2026-09-01", amount: "1.00" }, { id: "low/a" })
    const kept = fs.readdirSync(path.join(fx.root, "data", E)).map(n => [n, bytes(path.join(fx.root, "data", E, n))])
    const mv = (to: string) => () => open(fx).rename(E, "2026-03/e2", to)
    assert.throws(mv("2026-03/<<<<<<< ours"), /cannot start a row/)
    assert.throws(mv(".hid/e2"), /may not start with a dot/)
    assert.throws(mv("e2"), /names no file/)
    assert.throws(mv("LOW/e2"), /differs from LOW\.entry\.csv only in letter case/)
    assert.deepEqual(
      fs.readdirSync(path.join(fx.root, "data", E)).map(n => [n, bytes(path.join(fx.root, "data", E, n))]),
      kept
    )
    everyRefResolves(fx, "after refused renames")
    clean(fx)
  })

  test("a YAML record's rename refused by a row file that will not read leaves the record where it was", () => {
    const fx = full()
    fx.store.set(E, "2026-03/e2", { memo: "see notes/n1" })
    fs.appendFileSync(file(fx, E, "2026-03"), "\n") // a blank last line: the file no longer reads
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "broken"])
    const r = fx.dt("rename", "notes/n1", "n1-renamed")
    assert.notEqual(r.code, 0)
    assert.match(r.stderr, /2026-03\.entry\.csv: line \d+/)
    assert.equal(fx.git(["status", "--porcelain"]), "", "nothing moved")
  })
})

test("rows written through the exported writeRow are no later write's own; writeRow refuses an id of another file", () => {
  const fx = full()
  const pkgFile = path.join(fx.root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.dreamteamer.auto_commit = true
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "auto"])
  const s = open(fx)
  const d = s.descriptor(E)
  const row = { name: "zz", date: "2026-03-05", amount: "1.00" }
  assert.throws(() => writeRow(d, file(fx, E, "2026-03"), "2026-04/zz", row), /not a row of 2026-03\.entry\.csv/)
  writeRow(d, file(fx, E, "2026-03"), "2026-03/viaapi", row)
  assert.throws(() => s.set(E, "2026-03/e2", { memo: "m" }), /pending rows this command does not publish: .*viaapi/)
  assert.doesNotMatch(fx.git(["show", "HEAD"]), /viaapi/)
})

describe("killed part-way (the kill preload)", () => {
  // the three writes of a rename to another file: the insert into May, the references, the removal from March
  for (const [step, at, copy] of [
    ["insert", "after:2026-05.entry.csv", "2026-05/e1"],
    ["the reference rewrite", "before:2026-03.entry.csv", "2026-03/e1"],
  ]) {
    test(`a rename killed after ${step}: both records exist, every reference resolves, and dt rm of the copy repairs it`, () => {
      const fx = full()
      const r = dtKilled(fx, at, "rename", `${E}/2026-03/e1`, "2026-05/e1")
      assert.equal(r.code, 9, `the process died after ${step}: ${r.stderr}`)
      const s = open(fx)
      assert.equal(s.read(E, "2026-03/e1").fields.amount, "1.00", "the old record is there")
      assert.equal(s.read(E, "2026-05/e1").fields.amount, "1.00", "and so is the new one")
      everyRefResolves(fx, `after ${step}`)
      clean(fx, tempOf("2026-03.entry.csv"))
      dropLock(fx)
      // the copy nothing references goes, and one record is left that everything names
      const rm = fx.dt("rm", `${E}/${copy}`)
      assert.equal(rm.code, 0, rm.stderr)
      const t = open(fx)
      const kept = copy === "2026-05/e1" ? "2026-03/e1" : "2026-05/e1"
      assert.equal(t.has(E, copy), false)
      assert.equal(t.read("notes", "n1").fields.entry, `${E}/${kept}`)
      assert.equal(t.read(E, "2026-04/e6").fields.pair, `${E}/${kept}`)
      everyRefResolves(fx, `after ${step}, repaired`)
    })
  }

  for (const [verb, args, row] of [
    ["add", [`${E}`, "--name", "k", "--date", "2026-03-20", "--amount", "9.00"], "k"],
    ["set", [`${E}/2026-03/e2`, "memo=killed"], "e2"],
  ] as const)
    for (const step of ["torn", "before", "after"]) {
      test(`a ${verb} killed with its row file ${step === "after" ? "just replaced" : `${step} before the rename`} leaves that file whole, ${step === "after" ? "new" : "old"}`, () => {
        const fx = full()
        const f = file(fx, E, "2026-03")
        const old = bytes(f)
        const r = dtKilled(fx, `${step}:2026-03.entry.csv`, verb, ...args)
        assert.equal(r.code, 9, r.stderr)
        if (step === "after") {
          assert.notEqual(bytes(f), old)
          const fields = open(fx).read(E, `2026-03/${row}`).fields
          assert.equal(verb === "add" ? fields.amount : fields.memo, verb === "add" ? "9.00" : "killed")
          assert.equal([...open(fx).readAll(E, { within: "2026-03/" })].length, verb === "add" ? 5 : 4)
        } else assert.equal(bytes(f), old)
        clean(fx, tempOf("2026-03.entry.csv"))
      })
    }
})

test("reorder --init writes each row file once, and places every row", () => {
  const fx = full()
  const renamed: string[] = []
  const printed: string[] = []
  const [real, log] = [fs.renameSync, console.log]
  fs.renameSync = ((from, to) => {
    renamed.push(path.basename(String(to)))
    return real(from, to)
  }) as typeof fs.renameSync
  console.log = (m: string) => void printed.push(m)
  try {
    assert.equal(recordsCommand(fx.ws, open(fx), E, "reorder", { init: true }, []), 0)
  } finally {
    fs.renameSync = real
    console.log = log
  }
  assert.deepEqual(printed, ["✔ placed 6 record(s) in rank"])
  assert.deepEqual(renamed.sort(), ["2026-03.entry.csv", "2026-04.entry.csv"])
  const ranks = [...open(fx).readAll(E)].map(r => r.fields.rank)
  assert.equal(ranks.length, 6)
  assert.ok(ranks.every(Boolean))
  assert.equal(new Set(ranks).size, 6)
  clean(fx)
})

// Tier 2 — reading a row collection (`storage.format: csv`): a row's id is <file>/<row>, so a point
// read, an existence check and a reference check open the one file the id names and build no index; a
// listing walks the files in the order a folder of files would be walked; the decoded files held are
// bounded; and the row-file primitives every later verb writes through. Generated data only.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace } from "../helpers/ws.ts"
import { Store } from "../../src/store/Store.ts"
import {
  lineOf,
  readRow,
  rewriteRows,
  rowStats,
  setRowCacheLimit,
  writeRow,
  writeRows,
} from "../../src/store/lib/rowFile.ts"
import { columnsOf, isCanonical } from "../../src/record/rowsCsv.ts"
import { narrowRows } from "../../src/records/lib/narrowRows.ts"
import * as api from "../../src/api.ts"

const E = "ledger/entries"
const C = "ledger/control"
const FIELDS = {
  name: { type: "string", required: true },
  date: { type: "date" },
  amount: { type: "string" },
  memo: { type: "string" },
}
const ws = () =>
  workspace({
    namespaces: ["ledger"],
    collections: {
      [E]: { storage: { format: "csv" }, ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" }, fields: FIELDS },
      [C]: { storage: { format: "yaml" }, ids: { from: "{{ name | slug }}" }, fields: FIELDS },
      notes: {
        storage: { format: "yaml" },
        ids: { from: "{{ name | slug }}" },
        fields: { name: { type: "string" }, entry: { type: E } },
      },
    },
  })
const DEFAULT_LIMIT = 32 * 1024 * 1024
/** Drop every decoded file this process holds, so the next read is cold. */
const cold = () => setRowCacheLimit(DEFAULT_LIMIT)
after(cold)

/** Put one row through the primitive, at the file the store says the id names. */
const put = (store: Store, id: string, fields: Record<string, unknown>) => {
  const d = store.descriptor(E)
  writeRow(d, store.filePath(d, id), id, { name: localName(id), ...fields })
}
const localName = (id: string) => id.slice(id.lastIndexOf("/") + 1)
const fileOf = (fx, container: string) => path.join(fx.root, "data", E, `${container}.entry.csv`)
const lineFor = (file: string, local: string) =>
  fs
    .readFileSync(file, "utf8")
    .split("\n")
    .find(l => l.startsWith(local + ","))

/** What `fn` makes this process read and list under the ledger's folder: files opened, folders listed. */
function spy(root: string, fn: () => void): { opened: string[]; listed: string[] } {
  const under = path.join(root, "data", E)
  const opened: string[] = [],
    listed: string[] = []
  const [rf, rd] = [fs.readFileSync, fs.readdirSync]
  fs.readFileSync = ((p, ...a) => {
    if (String(p).startsWith(under)) opened.push(path.relative(under, String(p)))
    return rf(p, ...a)
  }) as typeof fs.readFileSync
  fs.readdirSync = ((p, ...a) => {
    if (String(p).startsWith(under)) listed.push(path.relative(under, String(p)) || ".")
    return rd(p, ...a)
  }) as typeof fs.readdirSync
  try {
    fn()
  } finally {
    fs.readFileSync = rf
    fs.readdirSync = rd
  }
  return { opened, listed }
}

/** Six monthly files of one row each, plus a second row in April. */
function months() {
  const fx = ws()
  for (let m = 1; m <= 6; m++) put(fx.store, `2026-0${m}/a`, { date: `2026-0${m}-01`, amount: `${m}.00` })
  put(fx.store, "2026-04/b", { date: "2026-04-02", amount: "9.00" })
  cold()
  return fx
}

describe("one row: the id names its file", () => {
  test("a point read opens one file and lists no folder", () => {
    const fx = months()
    const s = new Store({ root: fx.root })
    const opens = rowStats().opens
    let fields
    const seen = spy(fx.root, () => (fields = s.read(E, "2026-04/a").fields))
    assert.equal(fields.amount, "4.00")
    assert.deepEqual(seen, { opened: ["2026-04.entry.csv"], listed: [] })
    assert.equal(rowStats().opens - opens, 1)
    assert.match(s.filePath(s.descriptor(E), "2026-04/a"), /2026-04\.entry\.csv$/)
  })

  test("has, locate and a reference check each open the one file and list no folder", () => {
    const fx = months()
    const s = new Store({ root: fx.root })
    const seen = spy(fx.root, () => {
      assert.equal(s.has(E, "2026-04/b"), true)
      assert.equal(s.has(E, "2026-04/zzz"), false)
      assert.deepEqual(s.locate(E, "2026-04/b"), { file: `data/${E}/2026-04.entry.csv`, repo: "." })
      assert.throws(() => s.locate(E, "2026-04/zzz"), /no such record/)
      s.add("notes", { name: "n1", entry: `${E}/2026-04/a` })
      assert.throws(() => s.add("notes", { name: "n2", entry: `${E}/2026-04/zzz` }), /dangling reference/)
    })
    assert.deepEqual(new Set(seen.opened), new Set(["2026-04.entry.csv"]))
    assert.deepEqual(seen.listed, [])
    assert.equal(s.external(E, "2026-04/a"), null)
  })

  test("an outside append is seen by an open store, and a dot file is not data", () => {
    const fx = months()
    const s = new Store({ root: fx.root })
    assert.equal(s.ids(E).has("2026-04/c"), false)
    const f = fileOf(fx, "2026-04")
    fs.appendFileSync(f, lineFor(f, "b").replace(/^b,,b,/, "c,,c,") + "\n")
    const later = Date.now() / 1000 + 5
    fs.utimesSync(f, later, later)
    assert.equal(s.ids(E).has("2026-04/c"), true)
    assert.equal(s.read(E, "2026-04/c").fields.name, "c")
    fs.writeFileSync(path.join(path.dirname(f), ".2026-04.entry.csv.tmp-99999"), "id,name\nghost,x\n")
    fs.writeFileSync(path.join(path.dirname(f), ".hid.entry.csv"), "id,name\nghost,x\n")
    const t = new Store({ root: fx.root })
    assert.equal(
      [...t.ids(E).keys()].some(id => id.includes("ghost")),
      false
    )
    assert.equal(
      [...t.readAll(E)].some(r => r.id.includes("ghost")),
      false
    )
  })
})

describe("the id rules at the read side", () => {
  test("no container, a dot container, a container differing only in letter case: no other file's rows", () => {
    const fx = months()
    const s = new Store({ root: fx.root })
    assert.throws(() => s.read(E, "bread"), /a row's id is <file>\/<row> — "bread" names no file/)
    assert.equal(s.has(E, "bread"), false)
    // `.hid/a` would be the row `a` of `.hid.entry.csv`, a file the walk skips
    fs.writeFileSync(path.join(fx.root, "data", E, ".hid.entry.csv"), "id,name\na,hidden\n")
    assert.equal(s.has(E, ".hid/a"), false)
    assert.throws(() => s.read(E, ".hid/a"), /may not start with a dot/)
    assert.throws(() => s.read(E, "../x/a"), /invalid id/)
    put(s, "low/a", { date: "2026-07-01" })
    assert.equal(s.has(E, "low/a"), true)
    assert.equal(s.has(E, "Low/a"), false)
    assert.throws(() => s.read(E, "Low/a"), /no such record/)
    assert.throws(() => s.locate(E, "Low/a"), /no such record/)
    assert.equal([...s.readAll(E)].filter(r => r.id.toLowerCase() === "low/a").length, 1)
  })
})

describe("a listing", () => {
  test("is in the order a folder of files would be walked, ids that extend one another included", () => {
    const fx = ws()
    const ids = ["t1/a", "t1/a-b", "t1-b/a", "t1/b", "2026/03/x", "2026-03/y", "2026/z", "a/b/c", "a-b/c", "a/b-c/d"]
    for (const id of ids) {
      put(fx.store, id, {})
      fx.store.add(C, { name: localName(id) }, { id })
    }
    const s = new Store({ root: fx.root })
    const control = [...s.readAll(C)].map(r => r.id)
    assert.deepEqual(
      [...s.readAll(E)].map(r => r.id),
      control
    )
    assert.deepEqual([...s.ids(E).keys()], control)
    // and from a cold process, through `dt list`
    const listed = JSON.parse(fx.dt("list", E, "--json").stdout).map(r => r.id)
    assert.deepEqual(listed, control)
  })

  test("a top-level id `_starts_with` opens only the files it can match", () => {
    const fx = months()
    put(fx.store, "2026/03/x", { date: "2026-03-01" })
    put(fx.store, "2026/z", { date: "2026-03-01" })
    cold()
    const s = new Store({ root: fx.root })
    const list = (prefix: string) => {
      let ids
      const seen = spy(fx.root, () => {
        const where = JSON.stringify({ id: { _starts_with: prefix } })
        ids = narrowRows(s, s.descriptor(E), E, { where }).rows.map(r => r.id)
      })
      return { ids, opened: seen.opened.sort() }
    }
    assert.deepEqual(list("2026-04/"), { ids: ["2026-04/a", "2026-04/b"], opened: ["2026-04.entry.csv"] })
    assert.deepEqual(list("2026-04/b"), { ids: ["2026-04/b"], opened: [] }, "held decoded since the last read")
    cold()
    // a prefix up to a slash inside the container: `2026/` matches the rows of `2026.entry.csv` AND of `2026/03.entry.csv`
    assert.deepEqual(list("2026/"), { ids: ["2026/03/x", "2026/z"], opened: ["2026.entry.csv", "2026/03.entry.csv"] })
    cold()
    // no slash: the files whose container starts with it, and the one a prefix past its slash names
    assert.ok(list("2026-0").opened.every(f => f.startsWith("2026-0")))
    cold()
    assert.deepEqual(list("2026/0").opened, ["2026.entry.csv", "2026/03.entry.csv"])
    const json = JSON.parse(fx.dt("list", E, "--where", '{"id":{"_starts_with":"2026-04/"}}', "--json").stdout)
    assert.deepEqual(
      json.map(r => [r.id, r.amount]),
      [
        ["2026-04/a", "4.00"],
        ["2026-04/b", "9.00"],
      ]
    )
  })
})

test("the decoded files held stay under the bound, an evicted file is read again, and a changed file is read again", () => {
  const fx = ws()
  const N = 20
  for (let i = 0; i < N; i++)
    for (let r = 0; r < 30; r++)
      put(fx.store, `f${String(i).padStart(2, "0")}/r${r}`, { amount: `${i}.${String(r).padStart(2, "0")}` })
  const size = fs.statSync(fileOf(fx, "f00")).size
  const limit = size * 3 + 1
  setRowCacheLimit(limit)
  try {
    const s = new Store({ root: fx.root })
    const opens = rowStats().opens
    for (let i = 0; i < N; i++) {
      assert.equal(s.read(E, `f${String(i).padStart(2, "0")}/r7`).fields.amount, `${i}.07`)
      assert.ok(rowStats().cachedBytes <= limit, `after file ${i}: ${rowStats().cachedBytes} > ${limit}`)
    }
    assert.equal(rowStats().opens - opens, N)
    s.read(E, "f19/r1")
    assert.equal(rowStats().opens - opens, N, "the last file is still held")
    s.read(E, "f00/r1")
    assert.equal(rowStats().opens - opens, N + 1, "the first file was evicted, and is read again")
    // changed on disk in place, by another hand: read again
    const f = fileOf(fx, "f19")
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("19.07", "19.0700"))
    assert.equal(s.read(E, "f19/r7").fields.amount, "19.0700")
  } finally {
    cold()
  }
})

describe("the row-file primitives", () => {
  const four = () => {
    const fx = ws()
    for (const n of ["e1", "e2", "e3", "e4"]) put(fx.store, `2026-03/${n}`, { amount: "1.00", memo: `m ${n}` })
    const d = fx.store.descriptor(E)
    return { fx, d, f: fileOf(fx, "2026-03") }
  }
  const writes = (fn: () => unknown): string[] => {
    const real = fs.writeFileSync
    const out: string[] = []
    fs.writeFileSync = ((p, ...a) => (out.push(String(p)), real(p, ...a))) as typeof fs.writeFileSync
    try {
      fn()
    } finally {
      fs.writeFileSync = real
    }
    return out
  }

  test("writeRow: siblings byte-identical, through a dot temp file in the same folder, and an undo", () => {
    const { d, f } = four()
    const before = fs.readFileSync(f, "utf8")
    const lines = Object.fromEntries(["e1", "e3", "e4"].map(n => [n, lineFor(f, n)]))
    const mine = readRow(d, f, "2026-03/e2")
    let undo
    const temp = writes(() => (undo = writeRow(d, f, "2026-03/e2", { ...mine, memo: "changed, with a comma" }, mine)))
    assert.equal(temp.length, 1)
    assert.equal(path.dirname(temp[0]), path.dirname(f))
    assert.match(path.basename(temp[0]), /^\.2026-03\.entry\.csv\.tmp-\d+$/)
    for (const n of ["e1", "e3", "e4"]) assert.equal(lineFor(f, n), lines[n])
    assert.equal(lineFor(f, "e2"), 'e2,,e2,,1.00,"changed, with a comma"')
    assert.deepEqual(fs.readdirSync(path.dirname(f)), ["2026-03.entry.csv"], "no temp file is left")
    undo()
    assert.equal(fs.readFileSync(f, "utf8"), before)
    const created = path.join(path.dirname(f), "2026-09.entry.csv")
    const undoNew = writeRow(d, created, "2026-09/x", { name: "x" }, null)
    assert.ok(fs.existsSync(created))
    undoNew()
    assert.equal(fs.existsSync(created), false, "the undo of a write that made the file removes it")
  })

  test("writeRow: a write based on a row somebody else has since changed is refused, and writes nothing", () => {
    const { d, f } = four()
    const mine = readRow(d, f, "2026-03/e2")
    writeRow(d, f, "2026-03/e2", { ...mine, memo: "theirs" }) // no expectation: another writer's write
    const theirs = fs.readFileSync(f, "utf8")
    assert.throws(
      () => writeRow(d, f, "2026-03/e2", { ...mine, memo: "mine" }, mine),
      /changed on disk since it was read — nothing was written/
    )
    assert.throws(() => writeRow(d, f, "2026-03/e9", { name: "e9" }, mine), /changed on disk/)
    assert.throws(
      () => writeRow(d, f, "2026-03/e1", { name: "e1" }, null),
      /changed on disk/,
      "null: no such row expected"
    )
    assert.equal(fs.readFileSync(f, "utf8"), theirs)
  })

  test("writeRow: the file stays, as its header, when its last row goes", () => {
    const { fx, d } = four()
    const f = fileOf(fx, "2026-08")
    writeRow(d, f, "2026-08/solo", { name: "solo" }, null)
    writeRow(d, f, "2026-08/solo", null)
    assert.equal(fs.readFileSync(f, "utf8"), "id,created,name,date,amount,memo\n")
  })

  test("writeRows and rewriteRows: one write per file; rewriteRows leaves it canonical; undo restores the bytes", () => {
    const { d, f } = four()
    const e1 = readRow(d, f, "2026-03/e1")
    const changes = new Map([
      ["2026-03/e1", { ...e1, memo: "one" }],
      ["2026-03/e3", null],
      ["2026-03/e7", { name: "never added" }],
    ])
    assert.equal(writes(() => writeRows(d, f, changes)).length, 1)
    assert.deepEqual(
      fs
        .readFileSync(f, "utf8")
        .trim()
        .split("\n")
        .map(l => l.split(",")[0]),
      ["id", "e1", "e2", "e4"]
    )
    assert.equal(readRow(d, f, "2026-03/e1").memo, "one")
    // a file as a hand leaves it: columns reordered, CRLF
    const hand = "id,memo,name\r\nb,x,b\r\na,,a\r\n"
    fs.writeFileSync(f, hand)
    let undo
    assert.equal(
      writes(() => (undo = rewriteRows(d, f, (fields, local) => ({ ...fields, amount: `${local}!` })))).length,
      1
    )
    const text = fs.readFileSync(f, "utf8")
    assert.equal(isCanonical(text, columnsOf(d)), true)
    assert.equal(text, "id,created,name,date,amount,memo\na,,a,,a!,\nb,,b,,b!,x\n")
    assert.equal(lineOf(d, f, "2026-03/b"), 3)
    assert.equal(lineOf(d, f, "2026-03/zz"), 0)
    undo()
    assert.equal(fs.readFileSync(f, "utf8"), hand)
  })
})

describe("the public API and a row collection", () => {
  test("the one-record-per-file functions refuse a row collection, naming the row exports", () => {
    const fx = months()
    const d = fx.store.descriptor(E)
    const f = fileOf(fx, "2026-04")
    const said = /ledger\/entries keeps its records as rows of CSV files .*readRow.*writeRow/
    assert.throws(() => api.parseRecord(f, d), said)
    assert.throws(() => api.parseRecordText(fs.readFileSync(f, "utf8"), d), said)
    assert.throws(() => api.serialize(d, { name: "a" }), said)
    assert.throws(() => api.idFromRecordPath(d, "2026-04.entry.csv"), said)
    assert.equal(api.idFromRecordPath(fx.store.descriptor(C), "x.control.yaml"), "x", "other formats unchanged")
  })
})

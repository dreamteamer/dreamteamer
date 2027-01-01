// Tier 2 — what a write does to the OTHER rows' cells, for every cell type. Each write to a row file
// rewrites all of it, so a cell is the engine's own text, byte for byte, or the read stops: a list or map
// cell with a space, a 17-digit number or an unsorted key is refused, as a number cell is. And converting
// files to rows and back stores what the file format read, never another value. Generated data only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { compileQuietly, ENGINE_ROOT, seedOnce, workspace, writeCollection } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { Store } from "../../src/store/Store.ts"
import { columnsOf, encodeRows } from "../../src/record/rowsCsv.ts"
import { rewrite } from "../../src/store/lib/rowFile.ts"

const E = "ledger/entries"
const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const entries = (format: string) => ({
  storage: { format },
  ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
  fields: {
    name: { type: "string" },
    date: { type: "date" },
    note: { type: "string" },
    text: { type: "string" },
    at: { type: "datetime" },
    ok: { type: "boolean" },
    n: { type: "number" },
    i: { type: "integer" },
    kind: { type: "string", enum: ["in", "out"] },
    who: { type: "people" },
    tags: { type: "string", many: true },
    nums: { type: "number", many: true },
    meta: { type: "map" },
    box: { type: "object", fields: { w: { type: "number" }, label: { type: "string" } } },
  },
})
const seed = (format: string) => () =>
  workspace({
    namespaces: ["ledger"],
    collections: {
      people: { storage: { format: "yaml" }, ids: { from: "{{ name | slug }}" }, fields: { name: { type: "string" } } },
      [E]: entries(format),
    },
  })
const rows = seedOnce(seed("csv"))
const files = seedOnce(seed("yaml"))
const COLUMNS = ["created", ...Object.keys(entries("csv").fields)]
const fileOf = (fx: Fixture) => path.join(fx.root, "data", E, "2026-03.entry.csv")
/** A row file by hand: `cell`, as it stands, in column `field` of row `a`, and a plain row `sib`. */
function put(fx: Fixture, field: string, cell: string): string {
  const plain: Record<string, string> = { name: "a", date: "2026-03-01" }
  const line = (id: string, cells: Record<string, string>) => [id, ...COLUMNS.map(c => cells[c] ?? "")].join(",")
  const text = `${["id", ...COLUMNS].join(",")}\n${line("a", { ...plain, [field]: cell })}\n${line("sib", plain)}\n`
  fs.mkdirSync(path.dirname(fileOf(fx)), { recursive: true })
  fs.writeFileSync(fileOf(fx), text)
  return text
}
const bytes = (fx: Fixture) => fs.readFileSync(fileOf(fx), "utf8")
const other = (text: string) => text.split("\n").filter(l => !l.startsWith("sib,"))
const setSibling = (fx: Fixture) => fx.dt("set", `${E}/2026-03/sib`, "note=q")
const RULE = /a list or map cell must be written the way the engine writes it: in quotes, no spaces between items/

describe("a list, map or object cell", () => {
  test("holding numbers a float changes: set of another row, get, list, relocate refuse; check names the cell", () => {
    const fx = rows()
    const text = put(fx, "meta", '"{""n"":9007199254740993,""p"":12.50}"')
    for (const args of [
      ["set", `${E}/2026-03/sib`, "note=q"],
      ["get", `${E}/2026-03/sib`],
      ["list", E],
      ["rename", `${E}/2026-03/sib`, "2026-04/sib"],
      ["relocate", E],
    ]) {
      const r = fx.dt(...args)
      assert.equal(r.code, 1, args.join(" "))
      assert.match(r.stderr, /2026-03\.entry\.csv: line 2 \(a\): field meta is json but the cell reads/, args.join(" "))
      assert.match(r.stderr, RULE)
      assert.equal(bytes(fx), text, args.join(" "))
    }
    const c = fx.dt("check")
    assert.equal(c.code, 1)
    assert.match(c.stdout + c.stderr, /cannot be read — line 2 \(a\): field meta is json/)
    assert.doesNotMatch(c.stdout + c.stderr, /relocate|canonical/)
    const w = spawnSync(process.execPath, [BIN, "set", `${E}/2026-03/sib`, "note=q"], {
      cwd: fx.root,
      env: { ...process.env, DT_WITHHOLD_VALUES: "1" },
      encoding: "utf8",
    })
    assert.equal(w.stderr, "set: refused\ndata/ledger/entries/2026-03.entry.csv:2\n")
  })

  test("the engine's own cells keep their bytes through a write to another row", () => {
    const fx = rows()
    const values = [
      { tags: [], nums: [], meta: {} },
      {
        tags: [
          "",
          " ",
          "a,b",
          'say "hi"',
          "l1\nl2\r\nl3",
          "back\\slash \\n",
          "領収書",
          "🧾",
          "\u2028\u0085\v\0",
          "\ud800",
        ],
      },
      { nums: [0, -1.5, 1e21, 1e-7, 5e-324, 1.7976931348623157e308, 9007199254740991, 0.1 + 0.2] },
      {
        meta: {
          z: 1,
          a: { deep: [{ y: null, x: [true, false, []] }] },
          10: "ten",
          9: "nine",
          "": "empty",
          'k,"\n': {},
        },
      },
      { meta: JSON.parse('{"__proto__":{"a":1},"constructor":2}') },
      { box: { w: -0.25, label: 'x, "y"' } },
    ]
    put(fx, "note", "")
    const d = new Store(fx.ws).descriptor(E)
    rewrite(d, fileOf(fx), old => [
      ...old,
      ...values.map((v, k) => ({ id: `v${k}`, fields: { name: `v${k}`, date: "2026-03-01", ...v } })),
    ])
    const before = bytes(fx)
    const r = setSibling(fx)
    assert.equal(r.code, 0, r.stderr)
    assert.deepEqual(other(bytes(fx)), other(before))
    for (const [k, v] of values.entries()) {
      const got = new Store(fx.ws).read(E, `2026-03/v${k}`).fields
      for (const [f, want] of Object.entries(v)) assert.equal(JSON.stringify(got[f]), JSON.stringify(canon(want)), f)
    }
  })
})
/** `v` with its maps' keys in the order the engine writes them. */
const canon = (v: any): any =>
  Array.isArray(v)
    ? v.map(canon)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, canon(v[k])])
        )
      : v

describe("every cell type, spelled as the engine does not", () => {
  const REFUSED: [string, string[]][] = [
    ["ok", ["TRUE", "True", "1", "yes", '""', " true"]],
    ["n", ["12.50", "+1", " 1", '"1,5"', '""', "NaN"]],
    ["i", ["007", "-0", "1.0", '""']],
    ["text", ["a\\tb", "a\\"]], // a backslash the engine writes only before \, n and r
    ["tags", ["[]", '"[ ]"', '"[""a"", ""b""]"', '"[""\\u0041""]"', "a", '""', '"null"', "null"]],
    ["nums", ['"[1.0]"', '"[1e3]"', '"[-0]"', '"[9007199254740993]"', '"[0.1234567890123456789]"', '"[1e400]"']],
    ["meta", ['"{""a"": 1}"', '"{""b"":1,""a"":2}"', '"{""a"":1,""a"":2}"', '"{""a"":{""b"":1.50}}"', "{}"]],
    ["box", ['"{""w"":1.50}"', '"{""w"":1 }"']],
  ]
  const KEPT: [string, string[]][] = [
    ["text", ["plain", '""', "TRUE", "12.50", "007", "null", "a\\nb", '" x "', '"a,b"', "領収書"]],
    ["date", ["2026-3-1", "01/03/2026", "2026-03-01T00:00:00Z"]], // text to the file; `check` judges the value
    ["at", ["2026-03-01 10:00", "2026-03-01T10:00:00Z", "2026-03-01T10:00:00.000+02:00"]],
    ["created", ["2026-03-01T10:00:00Z"]],
    ["kind", ["IN", "nope"]],
    ["who", ["person-a", "people/nobody"]],
    ["ok", ["true", "false", ""]],
    ["n", ["12.5", "1e+21", ""]],
    ["tags", ['"[]"', '"[""a""]"', ""]],
  ]
  test("a boolean, a number, an escape, a list, a map, an object: refused, and no byte written", () => {
    const fx = rows()
    for (const [field, cells] of REFUSED)
      for (const cell of cells) {
        const text = put(fx, field, cell)
        const r = setSibling(fx)
        assert.equal(r.code, 1, `${field} ${cell}`)
        assert.match(r.stderr, /line 2 \(a\)/, `${field} ${cell}`)
        assert.equal(bytes(fx), text, `${field} ${cell}`)
      }
  })
  test('a string, a date, a datetime, an enum, a reference: text, kept as it stands; absent and "" stay apart', () => {
    const fx = rows()
    for (const [field, cells] of KEPT)
      for (const cell of cells) {
        const text = put(fx, field, cell)
        const r = setSibling(fx)
        assert.equal(r.code, 0, `${field} ${cell}: ${r.stderr}`)
        assert.deepEqual(other(bytes(fx)), other(text), `${field} ${cell}`)
      }
  })
  test("quotes a scalar did not need, or lacked around outer spaces: the quotes change, the value does not", () => {
    const fx = rows()
    for (const [field, cell, after] of [
      ["text", '"plain"', "plain"],
      ["text", " x ", '" x "'],
      ["date", '"2026-03-01"', "2026-03-01"],
      ["ok", '"true"', "true"],
      ["n", '"12.5"', "12.5"],
      ["i", '"12"', "12"],
    ]) {
      const text = put(fx, field, cell)
      const value = () => new Store(fx.ws).read(E, "2026-03/a").fields[field]
      const was = value()
      assert.equal(setSibling(fx).code, 0)
      assert.notDeepEqual(other(bytes(fx)), other(text))
      assert.deepEqual(other(bytes(fx)), other(put(fx, field, after)), `${field} ${cell}`)
      assert.equal(value(), was)
    }
  })
})

describe("files to rows and back", () => {
  const YAML = `name: a
date: '2026-03-01'
created: '2026-03-01T09:00:00+00:00'
n: 12.50
i: 9007199254740991
tags: [ "a,b", 'q"q', "l1\\nl2", "領収書" ]
nums: [1.0, 1e3, 0.1234567890123456789, 9007199254740993, 1e21, 1e-7]
meta: { z: 12.50, a: { b: 9007199254740993, c: [] }, e: {} }
box: { w: 1.50, label: "x" }
`
  const declare = (fx: Fixture, format: string) => {
    writeCollection(fx.root, E, entries(format))
    assert.equal(compileQuietly(fx.ws).code, 0)
  }
  const write = (fx: Fixture, text: string) => {
    const f = path.join(fx.root, "data", E, "2026-03", "a.entry.yaml")
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, text)
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "files"])
  }
  const get = (fx: Fixture) => {
    const r = fx.dt("get", `${E}/2026-03/a`, "--json")
    assert.equal(r.code, 0, r.stderr)
    const { $file: _f, $repo: _r, last_modified: _l, ...fields } = JSON.parse(r.stdout)
    return canon(fields)
  }
  const manifest = (fx: Fixture) => {
    const r = fx.dt("relocate", E, "--dry-run", "--json")
    assert.equal(r.code, 0, r.stderr)
    return JSON.parse(r.stdout).manifest
  }
  const move = (fx: Fixture, format: string) => {
    declare(fx, format)
    const m = manifest(fx)
    const r = fx.dt("relocate", E)
    assert.equal(r.code, 0, r.stderr)
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", format])
    return m
  }

  test("rows hold what `dt get` printed of the yaml, its manifest agrees, and back again", () => {
    const fx = files()
    write(fx, YAML)
    const was = get(fx)
    // what YAML reads: a float, so the digits past it were never in what the engine printed
    assert.equal(was.n, 12.5)
    assert.deepEqual(was.nums, [1, 1000, 0.12345678901234568, 9007199254740992, 1e21, 1e-7])
    assert.deepEqual(was.meta, { a: { b: 9007199254740992, c: [] }, e: {}, z: 12.5 })
    const m0 = move(fx, "csv")
    assert.deepEqual(get(fx), was)
    const text = bytes(fx)
    const d = new Store(fx.ws).descriptor(E)
    assert.equal(
      text,
      encodeRows(
        columnsOf(d),
        [{ id: "a", fields: was }].map(r => ({ ...r, fields: stored(d, r.fields) }))
      )
    )
    const m1 = move(fx, "yaml")
    assert.deepEqual(m1, m0, "the manifest of the rows is the manifest of the files")
    assert.deepEqual(get(fx), was)
    move(fx, "csv")
    assert.equal(bytes(fx), text, "and the rows come back byte for byte")
  })

  test("the largest and the smallest numbers go both ways", () => {
    for (const n of ["1e21", "1.7976931348623157e308", "5e-324", "-1e-7"]) {
      const fx = files()
      write(fx, `name: a\ndate: '2026-03-01'\nn: ${n}\nnums: [${n}]\n`)
      const was = get(fx)
      assert.equal(was.n, Number(n))
      move(fx, "csv")
      assert.deepEqual(get(fx), was, n)
      move(fx, "yaml")
      assert.deepEqual(get(fx), was, n)
    }
  })

  test("an integer past what a double holds is refused, counted, with nothing moved", () => {
    const fx = files()
    write(fx, "name: a\ndate: '2026-03-01'\ni: 9007199254740993\n")
    declare(fx, "csv")
    const r = fx.dt("relocate", E)
    assert.equal(r.code, 1)
    assert.match(r.stderr, /cannot be carried — wrong type in field i: 1/)
    assert.ok(!fs.existsSync(fileOf(fx)))
  })
})
const stored = (d: Parameters<typeof columnsOf>[0], f: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(f).filter(([k]) => columnsOf(d).some(c => c.name === k)))

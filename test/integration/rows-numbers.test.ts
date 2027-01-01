// Tier 2 — a number cell never changes its text. Every write to a row file rewrites all of it, so a cell
// the engine would spell another way (`12.50`, a 17-digit number, `-0`) is refused on read, by every verb,
// and a cell the engine wrote reads back byte for byte. Generated data only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { seedOnce, workspace } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { Store } from "../../src/store/Store.ts"
import { rewrite } from "../../src/store/lib/rowFile.ts"

const E = "ledger/entries"
const seeded = seedOnce(() =>
  workspace({
    namespaces: ["ledger"],
    collections: {
      [E]: {
        storage: { format: "csv" },
        ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
        fields: {
          name: { type: "string" },
          date: { type: "date" },
          note: { type: "string" },
          n: { type: "number" },
          i: { type: "integer" },
          s: { type: "string" },
        },
      },
    },
  })
)
const HEAD = "id,created,name,date,note,n,i,s"
const fileOf = (fx: Fixture) => path.join(fx.root, "data", E, "2026-03.entry.csv")
const row = (id: string, { n = "", i = "", s = "" }) => `${id},,${id},2026-03-01,,${n},${i},${s}`
/** The file, written by hand with these rows beside a plain one, `sib`, and committed. */
function put(fx: Fixture, cells: { n?: string; i?: string; s?: string }[]): string {
  const text =
    [HEAD, ...cells.map((c, k) => row(`r${String(k).padStart(4, "0")}`, c)), row("sib", {})].join("\n") + "\n"
  fs.mkdirSync(path.dirname(fileOf(fx)), { recursive: true })
  fs.writeFileSync(fileOf(fx), text)
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "by hand", "--allow-empty"])
  return text
}
const bytes = (fx: Fixture) => fs.readFileSync(fileOf(fx), "utf8")
const clean = (fx: Fixture, what: string) => assert.equal(fx.git(["status", "--porcelain"]), "", what)
const OTHERWISE_SPELLED = {
  n: [
    "9007199254740993",
    "12.50",
    "0.1234567890123456789",
    "1e3",
    "1E21",
    "1e21",
    "-0",
    "-0.0",
    "1.0",
    "007",
    "+1",
    "0.0000001",
    "1e400",
    "1e-400",
  ],
  i: ["-0", "007", "+1", "1e3", "1.0", "9007199254740993"],
}

describe("a number cell the engine would write otherwise is refused, and no verb changes a byte", () => {
  test("set of another row, get, list, rename, rm, relocate: each refuses, naming file, line, row, field and the rule", () => {
    const fx = seeded()
    put(fx, [{ n: "9007199254740993" }, { n: "12.50" }, { n: "0.1234567890123456789" }])
    for (const args of [
      ["set", `${E}/2026-03/sib`, "note=q"],
      ["add", E, "--name", "new", "--date", "2026-03-02"],
      ["get", `${E}/2026-03/sib`],
      ["list", E],
      ["rename", `${E}/2026-03/sib`, "2026-04/sib"],
      ["rm", `${E}/2026-03/sib`],
      ["relocate", E],
      ["relocate", E, "--dry-run"],
      ["set-field", E, "--name", "n", "--type", "string"],
      ["set-field", E, "--name", "n", "--type", "integer"],
      ["rename-field", E, "--name", "note", "--to", "remark"],
    ]) {
      const r = fx.dt(...args)
      assert.equal(r.code, 1, `${args.join(" ")}: ${r.stdout}`)
      assert.match(
        r.stderr,
        /2026-03\.entry\.csv: line 2 \(r0000\): field n is number but the cell reads .* write the cell as the engine writes numbers: no leading \+, no leading zeros, no trailing zeros after the decimal point/,
        args.join(" ")
      )
      clean(fx, args.join(" "))
    }
  })

  test("each such spelling, alone, for a number and for an integer; check points at the cell, never at relocate", () => {
    const fx = seeded()
    for (const [field, cells] of Object.entries(OTHERWISE_SPELLED))
      for (const cell of cells) {
        put(fx, [{ [field]: cell }])
        const r = fx.dt("set", `${E}/2026-03/sib`, "note=q")
        assert.equal(r.code, 1, `${field} ${cell}`)
        assert.match(r.stderr, new RegExp(`line 2 \\(r0000\\): field ${field} is`), cell)
        clean(fx, cell)
      }
    const c = fx.dt("check")
    assert.equal(c.code, 1)
    assert.match(
      c.stdout + c.stderr,
      /2026-03\.entry\.csv\n\s+cannot be read — line 2 \(r0000\): field i is integer .*write the cell as/
    )
    assert.doesNotMatch(c.stdout + c.stderr, /relocate|canonical/)
    clean(fx, "check")
  })

  test("an old version of the file holding one fails loudly in diff and history, and answers nothing wrong", () => {
    const fx = seeded()
    put(fx, [{ n: "12.50" }])
    put(fx, [{ n: "12.5" }])
    for (const verb of ["history", "diff"]) {
      const r = fx.dt(verb, `${E}/2026-03/r0000`)
      assert.equal(r.code, 1, `${verb}: ${r.stdout}`)
      assert.match(r.stderr, /line 2 \(r0000\): field n is number/)
      assert.equal(r.stdout, "")
    }
  })
})

describe("a number cell the engine wrote keeps its text", () => {
  test("a few thousand numbers, and extremes through `dt add`, survive a write to another row", () => {
    const fx = seeded()
    let seed = 7
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const view = new DataView(new ArrayBuffer(8))
    const numbers = [...Array(3000)].map((_, k) => {
      if (k % 3 === 0) return Math.round(rnd() * 1e9) / 100
      if (k % 3 === 1) return (rnd() - 0.5) * 10 ** Math.floor(rnd() * 40 - 20)
      view.setUint32(0, rnd() * 2 ** 32)
      view.setUint32(4, rnd() * 2 ** 32)
      const any = view.getFloat64(0) // any bit pattern
      return Number.isFinite(any) ? any : k
    })
    put(fx, [])
    const s = new Store(fx.ws)
    const fields = (k: number, n: number) => ({ name: `g${k}`, date: "2026-03-01", n, i: Math.trunc(n % 2 ** 53) })
    rewrite(s.descriptor(E), fileOf(fx), rows => [
      ...rows,
      ...numbers.map((n, k) => ({ id: `g${k}`, fields: fields(k, n) })),
    ])
    for (const [k, n] of ["9007199254740991", "1e+21", "1e-7", "5e-324", "-0", "12.50", "0.1"].entries()) {
      const r = fx.dt("add", E, "--name", `x${k}`, "--date", "2026-03-01", `--n=${n}`, `--i=${k}`)
      assert.equal(r.code, 0, `${n}: ${r.stderr}`)
    }
    const before = bytes(fx).split("\n")
    assert.ok(before.length > 3000)
    const r = fx.dt("set", `${E}/2026-03/sib`, "note=q")
    assert.equal(r.code, 0, r.stderr)
    const after = bytes(fx).split("\n")
    assert.deepEqual(
      after.filter(l => !l.startsWith("sib,")),
      before.filter(l => !l.startsWith("sib,"))
    )
    assert.ok(after.some(l => l.startsWith("sib,") && l.includes(",q,")))
  })

  test("set-field among string, number and integer: every cell keeps its text, or the verb is refused whole", () => {
    const WHOLE = ["0", "12", "-7", "9007199254740991"]
    const cases = {
      i: { from: "integer", ok: { number: WHOLE, string: WHOLE }, no: {} },
      n: {
        from: "number",
        ok: { integer: WHOLE, string: [...WHOLE, "1.5", "1e+21", "1e-7", "-0.25"] },
        no: { integer: ["1.5", "1e+21", "9007199254740992"] },
      },
      s: {
        from: "string",
        ok: { integer: WHOLE, number: [...WHOLE, "1.5", "1e+21", "1e-7"] },
        no: {
          integer: ["-0", "007", "+1", "1e3", "1.0", "x", "9007199254740993"],
          number: ["-0", "1.50", "1e3", "1e21", "+1", "Infinity", "NaN", "0x10", "9007199254740993"],
        },
      },
    }
    const column = (fx: Fixture, f: string) => {
      const [head, ...rows] = bytes(fx)
        .trimEnd()
        .split("\n")
        .map(l => l.split(","))
      return rows.map(r => r[head.indexOf(f)])
    }
    for (const [f, { from, ok, no }] of Object.entries(cases)) {
      for (const [to, cells] of Object.entries(ok as Record<string, string[]>)) {
        const fx = seeded()
        put(
          fx,
          cells.map(c => ({ [f]: c }))
        )
        const r = fx.dt("set-field", E, "--name", f, "--type", to)
        assert.equal(r.code, 0, `${from} to ${to}: ${r.stderr}`)
        assert.deepEqual(column(fx, f), [...cells, ""], `${from} to ${to}`)
      }
      for (const [to, cells] of Object.entries(no as Record<string, string[]>))
        for (const cell of cells) {
          const fx = seeded()
          const text = put(fx, [{ [f]: "12" }, { [f]: cell }])
          const r = fx.dt("set-field", E, "--name", f, "--type", to)
          assert.equal(r.code, 1, `${from} ${cell} to ${to}`)
          assert.match(r.stderr, new RegExp(`line 3: field ${f} cannot be read as ${to} — nothing was written. 1 cell`))
          assert.ok(cell === "x" || !r.stderr.replaceAll("2026-03", "").includes(cell), "no value is printed")
          assert.equal(bytes(fx), text)
          clean(fx, `${from} ${cell} to ${to}`)
        }
    }
  })
})

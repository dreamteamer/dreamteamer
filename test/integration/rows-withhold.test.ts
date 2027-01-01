// Tier 2 — value withholding, `DT_WITHHOLD_VALUES=1`: `bin/dreamteamer.js` runs the command as a child
// and prints only its structure. Every verb of `CORE_VERBS` (`merge-file` included) is run on a fixture
// whose every value and every id carries one mark, in a success, a refusal and an error — an unknown id,
// a bad flag, a thrown error — for a row collection and a file collection: the mark is in no output, and
// the exit code is the unwrapped run's. With the switch off, output is byte for byte what it is unset.
// Generated data only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawn } from "node:child_process"
import { copyWorkspace, ENGINE_ROOT, seedOnce, workspace } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { CORE_VERBS } from "../../src/coreVerbs.ts"
import { structure } from "../../src/lib/withhold.ts"
import { Store } from "../../src/store/Store.ts"
import { columnsOf, encodeRows } from "../../src/record/rowsCsv.ts"

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const MARK = "zqxv"
const R = "ledger/entries"
const F = "ledger/papers"
const seeded = seedOnce(() => {
  const fx = workspace({
    namespaces: ["ledger"],
    collections: {
      [F]: {
        storage: { format: "yaml" },
        ids: { from: "{{ name | slug }}" },
        fields: { name: { type: "string" }, note: { type: "string" } },
      },
      [R]: {
        storage: { format: "csv" },
        ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
        fields: {
          name: { type: "string", required: true },
          date: { type: "date", required: true },
          memo: { type: "string" },
          kind: { type: "string", enum: [`${MARK}in`, `${MARK}out`] },
          paper: { type: F },
        },
      },
    },
  })
  for (const n of [1, 2]) fx.store.add(F, { name: `${MARK}-p${n}`, note: `${MARK} note ${n}` })
  for (const n of [1, 2])
    fx.store.add(R, {
      name: `${MARK}-e${n}`,
      date: "2026-03-0" + n,
      memo: `${MARK} memo, ${n}`,
      kind: `${MARK}in`,
      paper: `${F}/${MARK}-p${n}`,
    })
  const merge = path.join(fx.root, "merge")
  fs.mkdirSync(merge)
  const rows = (memo: string) => `id,memo\n${MARK}-r1,${memo}\n`
  for (const [f, t] of Object.entries({
    o: rows("base"),
    a: rows(`${MARK} ours`),
    b: rows(`${MARK} theirs`),
    c: rows("base"),
  }))
    fs.writeFileSync(path.join(merge, f), t)
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "seed"])
  return fx
})

/** The cases of one collection's record verbs: [verb, ...args]. `id` is a marked record, `nope` a marked id that holds none. */
function recordCases(c: string, id: string, other: string, nope: string): string[][] {
  return [
    ["list", c, "--json"],
    ["list", c],
    ["list", c, "--where", `{"memo":"${MARK}"}`, "--bogus"],
    ["get", `${c}/${id}`, "--json"],
    ["get", `${c}/${id}`],
    ["get", `${c}/${nope}`],
    ["values", c, "name"],
    ["values", c, `${MARK}field`],
    ["add", c, "--name", `${MARK}-new`, "--date", "2026-04-01", "--memo", `${MARK} added`],
    ["add", c, "--name", `${MARK}-bad`, "--kind", `${MARK}notanenum`, "--date", "2026-04-01"],
    ["add", c, `--${MARK}field`, MARK],
    ["set", `${c}/${id}`, `memo=${MARK} changed`],
    ["set", `${c}/${id}`, `kind=${MARK}bad`],
    ["set", `${c}/${nope}`, `memo=${MARK}`],
    ["history", `${c}/${id}`, "--json"],
    ["history", `${c}/${nope}`],
    ["diff", `${c}/${id}`],
    ["diff", `${c}/${id}`, "--hash", `${MARK}nohash`],
    ["revert", `${c}/${id}`, "--hash", "HEAD"],
    ["revert", `${c}/${id}`],
    ["reorder", `${c}/${id}`, "--top"],
    ["next", `${c}/${id}`, "--json"],
    ["next", c, "--json"],
    ["next", `${MARK}-nocollection`],
    ["resolve", `${c}/${id}`, "memo"],
    ["resolve", `${c}/${nope}`, "memo"],
    ["commit", `${c}/${id}`, "--dry-run", "--json"],
    ["commit", `${c}/${nope}`],
    ["rename", `${c}/${other}`, `2026-05/${MARK}-moved`],
    ["rename", `${c}/${nope}`, `2026-05/${MARK}-x`],
    ["rename", `${c}/${id}`, `${MARK}-oneseg`],
    ["rm", `${c}/${id}`],
    ["rm", `${c}/${nope}`],
    ["relocate", c, "--dry-run", "--json"],
    ["relocate", `${MARK}-nocollection`],
    ["add-field", c, "--name", "extra", "--type", "string", "--description", `${MARK} d`],
    ["add-field", c, "--name", "kind", "--type", "string"],
    ["add-field", `${MARK}-nocollection`, "--name", "x"],
    ["set-field", c, "--name", "memo", "--description", `${MARK} d`],
    ["set-field", c, "--name", `${MARK}nofield`],
    ["rename-field", c, "--name", "memo", "--to", "remark", "--dry-run"],
    ["rename-field", c, "--name", `${MARK}nofield`, "--to", "x"],
    ["rename-value", c, "kind", `${MARK}in`, `${MARK}inner`, "--dry-run"],
    ["rename-value", c, "kind", `${MARK}nope`, "x"],
    ["rm-field", c, "--name", "memo", "--dry-run"],
    ["rm-field", c, "--name", `${MARK}nofield`],
    ["relations", "rebuild", c],
  ]
}
const WORKSPACE_CASES: string[][] = [
  ["init", "--bogus"],
  ["init", "--git"],
  ["install", "--dry-run", "--json"],
  ["install", `repos/${MARK}-nope`],
  ["install", "--bogus"],
  ["update", "--bogus"],
  ["update"],
  ["compile"],
  ["compile", "--bogus"],
  ["check"],
  ["check", `modules/${MARK}-nope`, "--alone"],
  ["check", "--bogus"],
  ["exports", "--dry-run", "--json"],
  ["exports", "--bogus"],
  ["doctor", "--json"],
  ["doctor", "--bogus"],
  ["status"],
  ["status", "--bogus"],
  ["setup", "--json", "--no-input"],
  ["setup", `${MARK}-nounit`],
  ["setup", "--bogus"],
  ["env", "--json"],
  ["env", `${MARK}-nomodule`],
  ["env", "--bogus"],
  ["run"],
  ["run", `${MARK}-nomodule`],
  ["changes", "--json"],
  ["changes", "--since", `${MARK}nosha`],
  ["changes", "--bogus"],
  ["commit", "--dry-run", "--json"],
  ["commit", "--bogus"],
  ["help"],
  ["version"],
  ["--version"],
  ["-v"],
  ["relations"],
  ["relations", "rebuild", `${MARK}-nocollection`],
  ["resolve", `${MARK} \${env:ZQXV_UNSET}`],
  ["fmt", "--dry-run"],
  ["fmt", `${MARK}-nocollection`],
  ["fmt", "--bogus"],
  ["reorder", R, "--init"],
  ["schema"],
  ["ensure"],
  ["update-field"],
  ["remove-field"],
  ["commands"],
  ["merge-file", "merge/o", "merge/a", "merge/b"],
  ["merge-file", "merge/o", "merge/c", "merge/c"],
  ["merge-file", "merge/o", `merge/${MARK}-none`, "merge/b"],
  ["merge-file"],
]

function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x])
  return m
}

interface Run {
  code: number | null
  stdout: string
  stderr: string
}
/** `dt …` in `root`, the switch set to `withhold` (undefined: unset). */
function dt(root: string, args: string[], withhold?: string): Promise<Run> {
  const env = { ...process.env }
  delete env.DT_WITHHOLD_VALUES
  if (withhold !== undefined) env.DT_WITHHOLD_VALUES = withhold
  return new Promise(resolve => {
    const p = spawn(process.execPath, [BIN, ...args], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    p.stdout.on("data", d => (stdout += d))
    p.stderr.on("data", d => (stderr += d))
    p.on("close", code => resolve({ code, stdout, stderr }))
  })
}

/** Run every group's cases, in order within a group, several groups at once; each group in two copies of the fixture. */
async function walk(groups: string[][][]) {
  const out: { args: string[]; plain: Run; withheld: Run }[] = []
  const queue = [...groups]
  const worker = async () => {
    for (let g = queue.shift(); g; g = queue.shift()) {
      const [a, b] = [copyWorkspace(seeded()), copyWorkspace(seeded())]
      for (const args of g) out.push({ args, plain: await dt(a.root, args), withheld: await dt(b.root, args, "1") })
    }
  }
  await Promise.all([...Array(8)].map(worker))
  return out
}

describe("value withholding", () => {
  test("every core verb: no mark in any output, the exit code unchanged", { timeout: 600_000 }, async () => {
    const groups = [
      ...groupBy(WORKSPACE_CASES, c => c[0]).values(),
      ...groupBy(
        recordCases(R, `2026-03/${MARK}-e1`, `2026-03/${MARK}-e2`, `2026-03/${MARK}-nope`),
        c => c[0]
      ).values(),
      ...groupBy(recordCases(F, `${MARK}-p1`, `${MARK}-p2`, `${MARK}-nope`), c => c[0]).values(),
    ]
    const runs = await walk(groups)
    const covered = new Set(runs.map(r => r.args[0]))
    for (const v of CORE_VERBS) assert.ok(covered.has(v), `no case runs ${v}`)
    for (const { args, plain, withheld } of runs) {
      const what = `dt ${args.join(" ")}`
      assert.equal(
        withheld.code,
        plain.code,
        `${what}: exit ${withheld.code}, unwrapped ${plain.code}\n${plain.stderr}`
      )
      assert.ok(
        !(withheld.stdout + withheld.stderr).includes(MARK),
        `${what} printed the mark:\n${withheld.stdout}${withheld.stderr}`
      )
    }
    // the fixture does print its marks when nobody withholds them, and every verb was walked both ways
    const shown = runs.filter(r => (r.plain.stdout + r.plain.stderr).includes(MARK))
    assert.ok(shown.length > 40, `only ${shown.length} unwrapped runs printed a mark`)
    const codes = groupBy(runs, r => r.args[0])
    for (const [verb, rs] of codes)
      if (
        ![
          "help",
          "version",
          "--version",
          "-v",
          "update",
          "init",
          "run",
          "reorder",
          "schema",
          "ensure",
          "update-field",
          "remove-field",
          "commands",
        ].includes(verb)
      ) {
        assert.ok(
          rs.some(r => r.plain.code === 0),
          `${verb}: no case succeeds`
        )
        assert.ok(
          rs.some(r => r.plain.code !== 0),
          `${verb}: no case fails`
        )
      }
  })

  test("what is printed: structure for JSON, a line count for text, refused with file, line and field for an error", async () => {
    const fx = seeded()
    const get = await dt(fx.root, ["get", `${R}/2026-03/${MARK}-e1`, "--json"], "1")
    const fields = JSON.parse(get.stdout)
    assert.equal(fields.memo, "string", "a value is its type name")
    assert.equal(fields.paper, "string")
    const list = await dt(fx.root, ["list", R, "--json"], "1")
    assert.equal(list.stdout.trim(), "2", "a list is its length")
    const text = await dt(fx.root, ["list", R], "1")
    assert.match(text.stdout, /^list: \d+ lines withheld\n$/)
    const bad = await dt(fx.root, ["set", `${R}/2026-03/${MARK}-e1`, `kind=${MARK}bad`], "1")
    assert.equal(bad.code, 1)
    assert.match(bad.stderr, /^set: refused\n(field kind\n)?$/)
    // a row file that will not read: its file and line, nothing else
    const file = path.join(fx.root, "data", R, "2026-03.entry.csv")
    fs.appendFileSync(file, `${MARK}-e9,"${MARK} broken\n`)
    const broken = await dt(fx.root, ["get", `${R}/2026-03/${MARK}-e1`], "1")
    assert.equal(broken.code, 1)
    assert.match(broken.stderr, /^get: refused\n.*2026-03\.entry\.csv:4\n$/)
    // ids used as map keys are counted, field names are kept
    assert.deepEqual(structure({ [`${R}/2026-03/${MARK}-e1`]: { memo: MARK }, [`${MARK}-p1`]: 1 }), 2)
    assert.deepEqual(structure({ memo: MARK, tags: [MARK, MARK], n: 3, ok: true, none: null }), {
      memo: "string",
      tags: 2,
      n: "number",
      ok: "boolean",
      none: "null",
    })
    assert.deepEqual(
      structure({ "2026-03": 4, bread: 1 }),
      2,
      "a key with a digit or a hyphen makes the object a count"
    )
  })

  test("with the switch off, output is byte for byte the unset run's", async () => {
    const fx = seeded()
    for (const args of [
      ["get", `${R}/2026-03/${MARK}-e1`, "--json"],
      ["list", F],
      ["get", `${F}/${MARK}-nope`],
    ]) {
      const [unset, off] = [await dt(fx.root, args), await dt(fx.root, args, "0")]
      assert.deepEqual(off, unset, args.join(" "))
      assert.ok((unset.stdout + unset.stderr).includes(MARK), "the values are printed as before")
    }
  })
})

describe("value withholding: cell text that looks like the engine's own words", () => {
  test("a cell reading `field <word>` or `<name>.csv:<n>`, and a map cell's keys, are not printed", async () => {
    const S = "Zzsecret"
    const fx = workspace({
      namespaces: ["ledger"],
      collections: {
        [R]: {
          storage: { format: "csv" },
          ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
          fields: {
            name: { type: "string" },
            date: { type: "date" },
            amount: { type: "integer" },
            meta: { type: "map" },
          },
        },
      },
    })
    const file = path.join(fx.root, "data", R, "2026-03.entry.csv")
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const put = (amount: string) => fs.writeFileSync(file, `id,name,date,amount,meta\na,a,2026-03-01,${amount},\n`)
    const seen = (r: Run) => assert.ok(!(r.stdout + r.stderr).includes(S), r.stdout + r.stderr)
    put(`field ${S}cell x`)
    const a = await dt(fx.root, ["list", R], "1")
    assert.equal(a.code, 1)
    assert.match(a.stderr, /2026-03\.entry\.csv/, "the file is still named")
    seen(a)
    seen(await dt(fx.root, ["add", R, "--name", "b", "--date", "2026-04-01", "--amount", `field ${S} x`], "1"))
    put(`${S}.csv:12`)
    seen(await dt(fx.root, ["get", `${R}/2026-03/a`], "yes"))
    put(`1`)
    fs.appendFileSync(file, `c,c,2026-03-02,,"{""Otherword"":2,""${S}key"":""v""}"\n`)
    const c = await dt(fx.root, ["get", `${R}/2026-03/c`, "--json"], "true")
    assert.equal(c.code, 0, c.stderr)
    seen(c)
    assert.doesNotMatch(c.stdout, /Otherword/)
  })

  test('an enum-list cell holding a `"` and a reference cell holding a line break print no word of it; nor does a missing id ending `.csv:5`', async () => {
    const fx = workspace({
      namespaces: ["ledger"],
      collections: {
        [F]: { storage: { format: "yaml" }, ids: { from: "{{ name | slug }}" }, fields: { name: { type: "string" } } },
        [R]: {
          storage: { format: "csv" },
          ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
          fields: {
            name: { type: "string" },
            date: { type: "date" },
            note: { type: "string" },
            tags: { type: "string", many: true, enum: ["t0", "t1", "t2"] },
            source: { type: F },
          },
        },
      },
    })
    const d = new Store({ root: fx.root }).descriptor(R)
    const file = path.join(fx.root, "data", R, "2026-03.entry.csv")
    fs.mkdirSync(path.dirname(file), { recursive: true })
    for (const fields of [{ tags: ['x" field Zzword "'] }, { source: `${F}/a\nfield Zzleak x` }]) {
      fs.writeFileSync(
        file,
        encodeRows(columnsOf(d), [{ id: "a", fields: { name: "a", date: "2026-03-01", ...fields } }])
      )
      const args = ["set", `${R}/2026-03/a`, "note=q"]
      const [plain, withheld] = [await dt(fx.root, args), await dt(fx.root, args, "1")]
      assert.match(plain.stderr, /Zz/, "the unwrapped refusal shows the cell")
      assert.equal(withheld.code, 1)
      assert.doesNotMatch(withheld.stdout + withheld.stderr, /Zz/)
    }
    const missing = await dt(fx.root, ["get", `${R}/2026-03/Zzsecretid.csv:5`], "1")
    assert.notEqual(missing.code, 0)
    assert.doesNotMatch(missing.stdout + missing.stderr, /Zz/)
  })

  // Everything that ends a line for a regular expression, a terminal or an editor, and everything the
  // patterns of `withhold.ts` look for. JSON leaves U+2028, U+2029 and U+0085 as they are.
  const SEPARATORS = ["\u2028", "\u2029", "\u0085", "\v", "\f", "\r", "\n", "\r\n", " ", '"', "(", ")", ": ", ".csv:5 "]
  const spy = seedOnce(() => {
    const fx = workspace({
      namespaces: ["ledger"],
      collections: {
        [F]: { storage: { format: "yaml" }, ids: { from: "{{ name | slug }}" }, fields: { name: { type: "string" } } },
        [R]: {
          storage: { format: "csv" },
          ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
          fields: {
            name: { type: "string" },
            date: { type: "date" },
            note: { type: "string" },
            kind: { type: "string", enum: ["k0", "k1"] },
            tags: { type: "string", many: true, enum: ["t0", "t1"] },
            source: { type: F },
            counts: { type: "map", values: "integer" },
            n: { type: "integer" },
          },
        },
      },
    })
    return fx
  })
  const COLUMNS = ["name", "date", "note", "kind", "tags", "source", "counts", "n"]
  const quoted = (v: string) => `"${v.replace(/"/g, '""')}"`
  /** One row, `a`, whose `field` cell holds `text`, as a hand or another tool can leave it; and a good row. */
  const write = (fx: Fixture, field: string, text: string, id = "a") => {
    const line = (at: string, cells: Record<string, string>) =>
      [at, ...COLUMNS.map(c => (cells[c] ? quoted(cells[c]) : ""))].join(",")
    const escaped = text.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\r/g, "\\r")
    const cell = { tags: JSON.stringify([text]), counts: JSON.stringify({ [text]: "x" }) }[field] ?? escaped
    const file = path.join(fx.root, "data", R, "2026-03.entry.csv")
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const good = { name: "a", date: "2026-03-01" }
    fs.writeFileSync(
      file,
      `${["id", ...COLUMNS].join(",")}\n${line(id, { ...good, [field]: cell })}\n${line("zz", good)}\n`
    )
  }
  const verbs = (id: string) => [
    ["get", `${R}/${id}`],
    ["get", `${R}/${id}`, "--json"],
    ["list", R],
    ["set", `${R}/${id}`, "note=q"],
    ["set", `${R}/2026-03/zz`, "note=q"],
    ["rename", `${R}/${id}`, "2026-05/moved"],
    ["relocate", R],
    ["check"],
    ["history", `${R}/${id}`],
  ]
  /** Each [field, text] in every verb, eight at a time: no word of it printed; how many unwrapped runs did print it. */
  async function hunt(cases: [string, string][], words: RegExp): Promise<number> {
    let shown = 0
    const queue = [...cases]
    const worker = async () => {
      const fx = copyWorkspace(spy())
      for (let c = queue.shift(); c; c = queue.shift()) {
        for (const args of verbs("2026-03/a")) {
          write(fx, ...c)
          const r = await dt(fx.root, args, "1")
          const what = `${args.join(" ")} with ${JSON.stringify(c)}`
          assert.doesNotMatch(r.stdout + r.stderr, words, what)
          assert.doesNotMatch(r.stderr, /field (?!name|date|note|kind|tags|source|counts|n\b)/, what)
          write(fx, ...c)
          if (args[0] === "set" && words.test((await dt(fx.root, args)).stderr)) shown++
        }
      }
    }
    await Promise.all([...Array(8)].map(worker))
    return shown
  }

  test("U+2028 in a cell, then `field <word>`: no verb prints the word, whatever the cell's type", async () => {
    const fields = ["kind", "tags", "source", "date", "counts", "n"]
    const cases = fields.map(f => [f, `${f === "source" ? `${F}/` : ""}x\u2028field Zzleak x`] as [string, string])
    const shown = await hunt(cases, /Zz/)
    assert.ok(shown >= fields.length, `unwrapped, only ${shown} refusals showed the cell`)
  })

  test("a marker between any two separators, in any cell, is never printed", { timeout: 600_000 }, async () => {
    const cases: [string, string][] = []
    for (const [i, a] of SEPARATORS.entries())
      for (const f of ["kind", "tags", "source", "counts", "n"]) {
        const b = SEPARATORS[(i * 5 + f.length) % SEPARATORS.length]
        cases.push([f, `${f === "source" ? `${F}/` : ""}x${a}field Zzleak${b}2026-03.entry.csv:98765${a}`])
      }
    assert.ok((await hunt(cases, /Zz|98765/)) > 40)
  })

  test("a row's id, a column's name and a map's key that read `field <word>` are not printed either", async () => {
    const fx = copyWorkspace(spy())
    for (const sep of [" ", "\u2028", "\u0085"]) {
      const id = `b${sep}field Zzleak x`
      write(fx, "kind", "nope", id)
      for (const args of verbs(`2026-03/${id}`)) {
        const r = await dt(fx.root, args, "1")
        assert.doesNotMatch(r.stdout + r.stderr, /Zz/, args.join(" "))
      }
    }
    const file = path.join(fx.root, "data", R, "2026-03.entry.csv")
    fs.writeFileSync(file, "id,Zzleak\na,b\n")
    const plain = await dt(fx.root, ["list", R])
    assert.match(plain.stderr, /unknown field Zzleak/)
    const r = await dt(fx.root, ["list", R], "1")
    assert.match(r.stderr, /^list: refused\n.*2026-03\.entry\.csv:1\n$/, "the file and the line are still named")
  })
})

// Tier 2 — the field verbs and the collection verbs on a row collection (`storage.format: csv`), each
// run beside a YAML collection of the same fields, ids and records: after `add-field`, `set-field`,
// `rm-field`, `rename-field`, `rename-value`, `rename collections/…` and `rm collections/…` the data
// equals the YAML control's, every row file is canonical under the descriptor just compiled, and each
// verb made one commit. Generated data only.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { seedOnce, workspace } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { gitPaths, onlyRows } from "../helpers/rows.ts"
import { Store } from "../../src/store/Store.ts"
import { rowFilesIn } from "../../src/store/lib/rowFile.ts"
import { columnsOf, isCanonical } from "../../src/record/rowsCsv.ts"
import { storageOf } from "../../src/record/storageOf.ts"

/** The dry run's counts line, `records N · refs M · descriptors K · values cleared V`. */
const counts = (fx: Fixture, ...args: string[]) => /records .*/.exec(fx.dt(...args, "--dry-run").stdout)?.[0]

const R = "ledger/rows"
const Y = "ledger/ctl"
const ID = { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" }
const FIELDS = {
  name: { type: "string", required: true },
  date: { type: "date", required: true },
  kind: { type: "string", enum: ["in", "out"] },
  amount: { type: "number" },
  tag: { type: "string" },
  memo: { type: "string" },
}
const seeded = seedOnce(() => {
  const fx = workspace({
    namespaces: ["ledger"],
    collections: {
      [R]: { storage: { format: "csv" }, ids: ID, fields: FIELDS },
      [Y]: { storage: { format: "yaml" }, ids: ID, fields: FIELDS },
    },
  })
  for (const c of [R, Y])
    for (let i = 1; i <= 5; i++)
      fx.store.add(c, {
        name: `r${i}`,
        date: `2026-0${i <= 3 ? 3 : 4}-0${i}`,
        kind: i % 2 ? "in" : "out",
        amount: i,
        tag: `t${i % 2}`,
        ...(i !== 4 && { memo: `memo ${i}, with a comma` }),
      })
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "seed"])
  return fx
})
const commits = (fx: Fixture) => Number(fx.git(["rev-list", "--count", "HEAD"]).trim())
/** id → fields, `created` aside: it is the moment of each add, not data either verb wrote. */
const data = (s: Store, c: string) =>
  Object.fromEntries([...s.readAll(c)].map(({ id, fields: { created: _, ...f } }) => [id, f]))

/**
 * Run `args` (with `{c}` for the collection) on the row collection and on its YAML control: each
 * exits 0 with one commit, the two hold equal data, and every row file is canonical under the new
 * descriptor; the repository gained nothing beside the data.
 */
function both(fx: Fixture, args: string[], rename?: (c: string) => string) {
  const before = gitPaths(fx)
  for (const c of [R, Y]) {
    const n = commits(fx)
    const r = fx.dt(...args.map(a => a.replace("{c}", c)))
    assert.equal(r.code, 0, `${args.join(" ")} on ${c}: ${r.stderr}${r.stdout}`)
    assert.equal(commits(fx), n + 1, `${args[0]} on ${c}: one commit`)
  }
  const [rows, ctl] = rename ? [rename(R), rename(Y)] : [R, Y]
  const s = new Store({ root: fx.root })
  if (!s.descriptors.has(rows)) return { s, before }
  assert.deepEqual(data(s, rows), data(s, ctl), `${args[0]}: the rows hold what the YAML control holds`)
  const d = s.descriptor(rows)
  const files = rowFilesIn(s.dir(d), d)
  assert.equal(files.length, 2)
  for (const f of files) assert.ok(isCanonical(fs.readFileSync(f, "utf8"), columnsOf(d)), `${f} is canonical`)
  assert.equal(fx.git(["status", "--porcelain", "data", "modules"]), "", `${args[0]} committed all it wrote`)
  onlyRows(fx, before, { [rows]: storageOf(d).suffix }, [ctl])
  return { s, before }
}
const header = (s: Store, c: string, container: string) => {
  const d = s.descriptor(c)
  return fs.readFileSync(path.join(s.dir(d), `${container}.${storageOf(d).suffix}.csv`), "utf8").split("\n")[0]
}

test("add-field: every row file gains the column", () => {
  const fx = seeded()
  const { s } = both(fx, ["add-field", "{c}", "--name", "note", "--type", "string"])
  assert.match(header(s, R, "2026-03"), /,note(,|$)/)
})

test("set-field: a column whose cells change encoding is rewritten under the new field", () => {
  const fx = seeded()
  const { s } = both(fx, ["set-field", "{c}", "--name", "tag", "--many"])
  assert.equal(s.read(R, "2026-03/r1").fields.tag, "t1")
})

test("set-field between scalar types reads each cell's text under the new type, both ways", () => {
  const fx = seeded()
  for (const [type, want] of [
    ["string", "1"],
    ["number", 1],
  ] as [string, unknown][]) {
    const r = fx.dt("set-field", R, "--name", "amount", "--type", type)
    assert.equal(r.code, 0, r.stderr)
    assert.equal(new Store({ root: fx.root }).read(R, "2026-03/r1").fields.amount, want, type)
  }
})

test("set-field to a type a held value cannot take is refused for rows, naming the file and line, no value; nothing changes", () => {
  const fx = seeded()
  const s = new Store({ root: fx.root })
  const files = rowFilesIn(s.dir(s.descriptor(R)), s.descriptor(R))
  const was = files.map(f => fs.readFileSync(f, "utf8"))
  const n = commits(fx)
  const r = fx.dt("set-field", R, "--name", "memo", "--type", "integer")
  assert.notEqual(r.code, 0)
  assert.match(r.stderr, /2026-03\.\w+\.csv: line 2: field memo cannot be read as integer — nothing was written/)
  assert.doesNotMatch(r.stderr, /memo 1/)
  assert.deepEqual(
    files.map(f => fs.readFileSync(f, "utf8")),
    was
  )
  assert.equal(commits(fx), n)
  assert.equal(fx.git(["status", "--porcelain"]), "")
})

test("set-field to number is refused while a cell would change its text (`1.50`, `1e3`, 17 digits), counted, no value; a column whose every cell survives is carried", () => {
  const fx = seeded()
  const put = (tags: string[]) => {
    tags.forEach((tag, i) => fx.store.set(R, `2026-0${i < 3 ? 3 : 4}/r${i + 1}`, { tag }))
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "tags"])
  }
  put(["9007199254740993", "1.50", "1e3", "12", "-0.25"])
  const s = new Store({ root: fx.root })
  const files = rowFilesIn(s.dir(s.descriptor(R)), s.descriptor(R))
  const bytes = files.map(f => fs.readFileSync(f, "utf8"))
  const n = commits(fx)
  const r = fx.dt("set-field", R, "--name", "tag", "--type", "number")
  assert.notEqual(r.code, 0)
  assert.match(
    r.stderr,
    /2026-03\.\w+\.csv: line 2: field tag cannot be read as number — nothing was written\. 3 cell\(s\)/
  )
  assert.doesNotMatch(r.stderr, /9007|1\.50|1e3/)
  assert.deepEqual(
    files.map(f => fs.readFileSync(f, "utf8")),
    bytes
  )
  assert.equal(commits(fx), n)
  assert.equal(fx.git(["status", "--porcelain"]), "", "the descriptor source is put back too")
  put(["7", "1.5", "1000", "12", "-0.25"])
  const ok = fx.dt("set-field", R, "--name", "tag", "--type", "number")
  assert.equal(ok.code, 0, ok.stderr)
  assert.deepEqual(
    [1, 2, 3, 4, 5].map(i => new Store({ root: fx.root }).read(R, `2026-0${i < 4 ? 3 : 4}/r${i}`).fields.tag),
    [7, 1.5, 1000, 12, -0.25]
  )
})

test("rm-field: the column goes with its values, and the count cleared is the control's", () => {
  const fx = seeded()
  const plans = [R, Y].map(c => counts(fx, "rm-field", c, "--name", "memo"))
  assert.match(plans[0], /values cleared 4$/)
  assert.equal(plans[0], plans[1])
  const { s } = both(fx, ["rm-field", "{c}", "--name", "memo"])
  assert.doesNotMatch(header(s, R, "2026-03"), /memo/)
})

test("rename-field: the column is renamed in every file", () => {
  const fx = seeded()
  const plans = [R, Y].map(c => counts(fx, "rename-field", c, "--name", "memo", "--to", "note"))
  assert.match(plans[0], /^records 4 /)
  assert.equal(plans[0], plans[1])
  const { s } = both(fx, ["rename-field", "{c}", "--name", "memo", "--to", "note"])
  assert.match(header(s, R, "2026-04"), /,note(,|$)/)
  assert.equal(s.read(R, "2026-03/r1").fields.note, "memo 1, with a comma")
})

test("rename-value: each row holding the value is rewritten", () => {
  const fx = seeded()
  const { s } = both(fx, ["rename-value", "{c}", "kind", "out", "spent"])
  assert.equal(s.read(R, "2026-03/r2").fields.kind, "spent")
})

test("rename collections/…: the folder, the files' suffix and the references move in one commit", () => {
  const fx = seeded()
  const to = (c: string) => `${c}-new`
  const { s } = both(fx, ["rename", "collections/{c}", "{c}-new"], to)
  const d = s.descriptor(to(R))
  assert.deepEqual(
    rowFilesIn(s.dir(d), d).map(f => path.basename(f)),
    [`2026-03.${storageOf(d).suffix}.csv`, `2026-04.${storageOf(d).suffix}.csv`]
  )
  assert.equal(fs.existsSync(path.join(fx.root, "data", R)), false)
})

test("rename collections/… of rows: refused over a pending row; the merge line follows the collection, in its commit", () => {
  const fx = seeded()
  fx.store.add(R, { name: "pending", date: "2026-03-09" })
  const r = fx.dt("rename", `collections/${R}`, "ledger/moved")
  assert.notEqual(r.code, 0)
  assert.match(r.stderr, /also holds pending rows this command does not publish: .*pending/)
  fx.store.rm(R, "2026-03/pending")
  const ok = fx.dt("rename", `collections/${R}`, "ledger/moved")
  assert.equal(ok.code, 0, ok.stderr)
  assert.equal(fx.git(["status", "--porcelain", "--", ".gitattributes"]), "", "the attributes are in the commit")
  const attrs = fs.readFileSync(path.join(fx.root, ".gitattributes"), "utf8")
  assert.match(attrs, /^data\/ledger\/moved\/\*\*\/\*\.\w+\.csv merge=dreamteamer-rows$/m)
  assert.doesNotMatch(attrs, /ledger\/rows/, "the old line is gone")
})

test("rm collections/… --force: the descriptor goes, one commit; its row files stay", () => {
  const fx = seeded()
  both(fx, ["rm", "collections/{c}", "--force"])
  const r = fx.dt("check")
  // five YAML records; the two row files are record data only while some collection keeps rows (rows-check)
  assert.match(r.stdout, /⚠ data\/ledger\/ — 5 record files no collection here reads/)
  assert.equal(new Store({ root: fx.root }).descriptors.has(R), false)
  assert.equal(fs.readdirSync(path.join(fx.root, "data", R)).filter(f => f.endsWith(".csv")).length, 2)
})

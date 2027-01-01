// Tier 2 — the counted measures of a row collection, as assertions (design section 10, request lines 10
// and 16). One COLD `dt` process per command, with a preload (`test/helpers/countOpens.ts`) that counts
// the row files read, the folder walks and the row files written under the ledger's folder, and the
// engine's own `rowStats()`. The ledger is GENERATED and written directly as files
// (`test/helpers/ledger.ts`), with a marker in a cell of every row.
//
// - At 100,000 rows in 12 files: every verb of CORE_VERBS, run against another collection, opens no row
//   file and walks no ledger folder — except the whole-workspace passes request line 16 names (the
//   reference scans of rm and rename, check, exports), which are counted and may read each file once.
// - At 100, 1,000, 10,000 and 12,000 rows in 12 files: a point read opens one file and walks no folder;
//   a command elsewhere that references a ledger row opens that row's file and no other; a list by
//   container opens that file; check and exports read each file once; with rows pending, status,
//   changes and commit --dry-run open only the changed files; one changed line per changed row; the
//   files each write verb writes; no marker in an output that did not ask for ledger rows.
// - Two sessions branch from one row file and merge, in the 30 scenarios of the bench
//   (`test/perf/rows-bench.ts --collisions`): a file of 8, 83 and 833 rows (a 100-, 1,000- and
//   10,000-row ledger over 12 files), hash and time-ordered ids, each side adding and editing rows. The
//   merge by id (`mergeRowsText`, what the merge driver runs) conflicts EXACTLY when one file per record
//   does, and otherwise loses no row and holds exactly the records the file-per-record merge holds. 200
//   seeded trials per scenario, as the bench runs; the percentages are the bench's to print.
// Generated data only.
import { test, describe, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { CORE_VERBS } from "../../src/coreVerbs.ts"
import { buildLedger, copyLedger, dtCounted, filesRead, L, MARKER, MONTHS, P } from "../helpers/ledger.ts"
import type { Counted, Ledger } from "../helpers/ledger.ts"
import { collisions, DOES, SHAPES, SIZES, sameAsControl } from "../perf/rows-bench.ts"

const ALL_FILES = (lg: Ledger): string[] =>
  [...MONTHS.map(m => lg.fileOf(m)), ...MONTHS.slice(0, 4).map(m => `papers/${m}.paper.csv`)].sort()
const run = (lg: Ledger, ...args: string[]): Counted => dtCounted(lg.fx.root, lg.dir, args)
const ok = (r: Counted, what: string): Counted => (assert.equal(r.code, 0, `${what}: ${r.out.slice(0, 400)}`), r)
const noMarker = (r: Counted, what: string): void =>
  assert.ok(!r.out.includes(MARKER), `${what} printed a ledger value without being asked for rows`)
/** Every file read exactly once, and every file of the ledger read. */
const eachOnce = (lg: Ledger, r: Counted, what: string): void => {
  assert.deepEqual(filesRead(r.counts), ALL_FILES(lg), `${what} read every row file`)
  for (const [f, n] of Object.entries(r.counts.reads)) assert.equal(n, 1, `${what} read ${f} ${n} times`)
}

// ---------------------------------------------------------------- 100,000 rows: every verb elsewhere
/**
 * Each verb as it runs against the other collection (`notes`), in order: a write is committed, changed
 * or reverted by the verbs after it. `scan`: a whole-workspace pass request line 16 excepts — counted,
 * and every file read at most once; `refs`: a reference scan for a record no row names, which decodes no
 * row (design section 10: rows are decoded only in the files that name the record). `fails`: the verb answers with an error by design, which still
 * must read nothing. `lists`: why the verb lists the ledger's folders (and still reads no file). A verb with a `why` is not run, and the reason is the record of it.
 */
type Step = { args: string[]; scan?: true; refs?: true; fails?: true; lists?: string } | { why: string }
const SWEEP = (seed: string): [string, Step][] => [
  ["help", { args: ["help"] }],
  ["version", { args: ["version"] }],
  ["--version", { args: ["--version"] }],
  ["-v", { args: ["-v"] }],
  ["compile", { args: ["compile"] }],
  ["status", { args: ["status"] }],
  [
    "doctor",
    {
      args: ["doctor"],
      lists:
        "reports a leftover temp file in a row collection's folder (plan A3): it lists the folder and reads no file",
    },
  ],
  ["env", { args: ["env"] }],
  ["run", { args: ["run"], fails: true }],
  ["list", { args: ["list", "notes"] }],
  ["get", { args: ["get", "notes/note-3", "--json"] }],
  ["values", { args: ["values", "notes", "kind"] }],
  ["next", { args: ["next", "notes/note-3"] }],
  ["resolve", { args: ["resolve", "notes/note-3", "text"] }],
  ["relations", { args: ["relations", "notes"] }],
  ["add", { args: ["add", "notes", "--name", "added note"] }],
  ["set", { args: ["set", "notes/note-4", "text=changed"] }],
  ["changes", { args: ["changes"] }],
  ["commit", { args: ["commit", "notes", "-m", "notes"] }],
  ["history", { args: ["history", "notes/note-4"] }],
  ["diff", { args: ["diff", "notes/note-4"] }],
  ["revert", { args: ["revert", "notes/note-4", "--hash", seed] }],
  ["reorder", { args: ["reorder", "notes", "--init"] }],
  ["add-field", { args: ["add-field", "notes", "--name", "extra", "--type", "string"] }],
  ["set-field", { args: ["set-field", "notes", "--name", "extra", "--description", "more"] }],
  ["rename-field", { args: ["rename-field", "notes", "--name", "extra", "--to", "other"] }],
  ["rm-field", { args: ["rm-field", "notes", "--name", "other"] }],
  ["rename-value", { args: ["rename-value", "notes", "kind", "a", "c"] }],
  ["relocate", { args: ["relocate", "notes"] }],
  ["fmt", { args: ["fmt", "--dry-run"] }],
  ["rm", { args: ["rm", "notes/note-1"], scan: true, refs: true }],
  // rename also asks every collection's ids whether one ends in the old basename, which a bare
  // `[[note-2]]` could name (Store.basenameOwners): the id index of design section 10, step 4
  ["rename", { args: ["rename", "notes/note-2", "note-2b"], scan: true }],
  ["exports", { args: ["exports"], scan: true }],
  ["check", { args: ["check"], scan: true }],
  ["merge-file", { args: ["merge-file", "base.txt", "ours.txt", "theirs.txt"] }],
  ["schema", { args: ["schema"], fails: true }],
  ["ensure", { args: ["ensure"], fails: true }],
  ["update-field", { args: ["update-field"], fails: true }],
  ["remove-field", { args: ["remove-field"], fails: true }],
  ["commands", { args: ["commands"], fails: true }],
  ["init", { why: "makes a new workspace; it names no collection, and run here it would write a second one" }],
  ["install", { why: "installs modules from a registry and compiles; compile is run above" }],
  ["update", { why: "updates installed modules from a registry; reads no record" }],
  ["setup", { why: "drives a module's interactive setup units; this workspace's modules declare none to drive" }],
]

describe("cold start at 100,000 rows in 12 files: every verb on another collection", () => {
  let lg: Ledger
  before(() => {
    lg = buildLedger(100_000)
    for (const [f, t] of [
      ["base.txt", "id,name\nr1,one\n"],
      ["ours.txt", "id,name\nr1,one\nr2,two\n"],
      ["theirs.txt", "id,name\nr0,zero\nr1,one\n"],
    ])
      fs.writeFileSync(path.join(lg.fx.root, f), t)
  })

  test("every verb of CORE_VERBS is run or excepted with its reason", () => {
    const named = new Set(SWEEP("x").map(([v]) => v))
    assert.deepEqual([...named].sort(), [...CORE_VERBS].sort())
  })

  test("opens no row file and walks no ledger folder, except the passes that read each file once", () => {
    const seed = lg.fx.git(["rev-parse", "HEAD"])
    const table: Record<string, unknown>[] = []
    for (const [verb, step] of SWEEP(seed)) {
      if ("why" in step) continue
      const r = run(lg, ...step.args)
      const rs = r.counts.rowStats
      table.push({
        verb,
        exit: r.code,
        files: filesRead(r.counts).length,
        walks: r.counts.walks.length,
        bytes: rs.bytes,
        rowsDecoded: rs.rowsDecoded,
        marker: r.out.includes(MARKER),
        ms: Math.round(r.ms),
      })
      if (step.fails) assert.notEqual(r.code, 0, `${verb} answers with an error`)
      else ok(r, verb)
      noMarker(r, verb)
      assert.deepEqual(r.counts.written, [], `${verb} wrote a row file`)
      if (step.scan) {
        for (const [f, n] of Object.entries(r.counts.reads)) assert.equal(n, 1, `${verb} read ${f} ${n} times`)
        if (step.refs) assert.equal(rs.rowsDecoded, 0, `${verb} decoded rows no file names the record in`)
        continue
      }
      assert.deepEqual(r.counts.reads, {}, `${verb} read a row file`)
      if (!step.lists) assert.deepEqual(r.counts.walks, [], `${verb} walked the ledger`)
      assert.equal(rs.opens, 0, verb)
    }
    console.log(`# 100,000 rows, ${lg.bytes} bytes in 12 files — one cold process per verb`)
    console.table(table)
  })
})

// ---------------------------------------------------------------- 100 to 12,000 rows: each measure
for (const n of [100, 1_000, 10_000, 12_000])
  describe(`counted at ${n.toLocaleString("en")} rows in 12 files`, () => {
    let lg: Ledger
    before(() => (lg = buildLedger(n)))

    test("a point read opens one file and walks no folder", () => {
      const m = "2026-03"
      const r = ok(run(lg, "get", `${L}/${lg.firstOf[m]}`, "--json"), "get")
      assert.deepEqual(r.counts.reads, { [lg.fileOf(m)]: 1 })
      assert.deepEqual(r.counts.walks, [])
      assert.equal(r.counts.rowStats.opens, 1)
      assert.ok(r.out.includes(MARKER), "the row was printed: the read is real")
    })

    test("a command elsewhere that references a ledger row opens that row's file and no other", () => {
      const w = copyLedger(lg)
      const r = ok(run(w, "set", "links/link-2026-05", `entry=${L}/${w.firstOf["2026-08"]}`), "set links")
      assert.deepEqual(r.counts.reads, { [w.fileOf("2026-08")]: 1 })
      assert.deepEqual(r.counts.walks, [])
      noMarker(r, "set links")
      const dangling = run(w, "set", "links/link-2026-05", `entry=${L}/2026-09/e-nothere`)
      assert.notEqual(dangling.code, 0, "a reference to no row is refused: the file is what was checked")
      assert.deepEqual(filesRead(dangling.counts), [w.fileOf("2026-09")])
    })

    test("a list by container opens that file only", () => {
      const r = ok(run(lg, "list", L, "--where", '{"id":{"_starts_with":"2026-03/"}}', "--json"), "list")
      assert.deepEqual(r.counts.reads, { [lg.fileOf("2026-03")]: 1 })
      assert.equal(JSON.parse(r.out.trim()).length, Math.ceil((n - 2) / 12), "every row of the month is listed")
    })

    test("check and exports read each file once", () => {
      for (const verb of ["check", "exports"]) {
        const r = ok(run(lg, verb), verb)
        eachOnce(lg, r, verb)
        noMarker(r, verb)
      }
    })

    test("with rows pending, status, changes and commit --dry-run open only the changed files; one line per row", () => {
      const w = copyLedger(lg)
      const [a, b] = [w.firstOf["2026-03"], w.firstOf["2026-04"]]
      ok(run(w, "set", `${L}/${a}`, "memo=changed one"), "set")
      assert.equal(w.fx.git(["diff", "--numstat"]), `1\t1\tdata/ledger/${w.fileOf("2026-03")}`)
      for (const args of [["status"], ["changes"], ["commit", "--dry-run"]]) {
        const r = ok(run(w, ...args), args.join(" "))
        assert.deepEqual(r.counts.reads, { [w.fileOf("2026-03")]: 1 }, args.join(" "))
        if (args[0] === "status") assert.match(r.out, /pending: 1 record\(s\)/, "status counts the pending row")
        else assert.ok(r.out.includes(a), `${args.join(" ")} names the pending row`)
        noMarker(r, args.join(" "))
      }
      // a second row of the same file, and one of another: three changed lines in two files
      const locals = fs
        .readFileSync(path.join(w.dir, w.fileOf("2026-03")), "utf8")
        .split("\n")
        .slice(1, 4)
        .map(l => l.split(",")[0])
      const second = `2026-03/${locals.find(l => `2026-03/${l}` !== a)}`
      ok(run(w, "set", `${L}/${second}`, "memo=changed two"), "set")
      ok(run(w, "set", `${L}/${b}`, "memo=changed three"), "set")
      const numstat = w.fx.git(["diff", "--numstat"]).split("\n")
      assert.deepEqual(numstat, [
        `2\t2\tdata/ledger/${w.fileOf("2026-03")}`,
        `1\t1\tdata/ledger/${w.fileOf("2026-04")}`,
      ])
      const r = ok(run(w, "status"), "status")
      assert.deepEqual(r.counts.reads, { [w.fileOf("2026-03")]: 1, [w.fileOf("2026-04")]: 1 })
      assert.match(r.out, /pending: 3 record\(s\)/)
    })

    test("the files each write verb writes", () => {
      const w = copyLedger(lg)
      const written = (...args: string[]): string[] => ok(run(w, ...args), args.join(" ")).counts.written
      const [a, b, c, e] = ["2026-03", "2026-04", "2026-06", "2026-09"].map(m => w.firstOf[m])
      const f = (m: string) => w.fileOf(m)
      assert.deepEqual(written("add", L, "--name", "new row", "--date", "2026-05-03", "--amount", "1.00"), [
        f("2026-05"),
      ])
      assert.deepEqual(written("set", `${L}/${a}`, "memo=edited"), [f("2026-03")])
      assert.deepEqual(written("rm", `${L}/${e}`), [f("2026-09")])
      assert.deepEqual(written("rename", `${L}/${b}`, "2026-04/renamed-here"), [f("2026-04")])
      assert.deepEqual(written("rename", `${L}/${c}`, "2026-10/moved"), [f("2026-06"), f("2026-10")].sort())
      const link = fs.readFileSync(path.join(w.fx.root, "data", "links", "link-2026-06.link.yaml"), "utf8")
      assert.match(link, /2026-10\/moved/, "the reference to the moved row was rewritten")
      // a write that moves an inverse field writes the partner's file too: two files, then three
      const p03 = "papers/2026-03.paper.csv"
      const p04 = "papers/2026-04.paper.csv"
      assert.deepEqual(written("set", `${L}/${a}`, `papers=${P}/2026-03/paper`), [f("2026-03"), p03].sort())
      assert.deepEqual(written("set", `${L}/${a}`, `papers=${P}/2026-04/paper`), [f("2026-03"), p03, p04].sort())
      // and one changed line per changed row in each of them
      for (const line of w.fx.git(["diff", "--numstat", "--", "data/ledger/papers"]).split("\n"))
        assert.match(line, /^1\t1\t/)
    })
  })

// ---------------------------------------------------------------- merge collisions
const TRIALS = 200

test("collisions: merge by id: 30 scenarios, conflicts equal to one file per record, no lost row", () => {
  const scenarios = collisions({ sizes: SIZES, trials: TRIALS })
  assert.equal(scenarios.length, 30)
  assert.equal(SIZES.length * SHAPES.length * DOES.length, 30)
  let conflicts = 0
  let merged = 0
  for (const s of scenarios) {
    const at = `${s.rows_in_file} rows, ${s.ids} ids, ${s.each_side}`
    s.trials.forEach((t, i) => {
      assert.equal(t.byId.conflict, t.control.conflict, `${at}, trial ${i}: merge by id conflict differs from files`)
      if (t.control.conflict) return void conflicts++
      merged++
      assert.equal(sameAsControl(t), true, `${at}, trial ${i}: the merged rows are not the control's records`)
      // no row lost: every record of the base and of both sides is in the merged file
      assert.equal(t.byId.rows.size, t.control.records.size, `${at}, trial ${i}: row count`)
    })
  }
  // not vacuous: both outcomes occur
  assert.ok(conflicts > 0 && merged > 0, `conflicts ${conflicts}, clean merges ${merged}`)
})

test("collisions: merge by id: an edit of one row on both sides conflicts as it does for files; adds alone never do", () => {
  const [edits] = collisions({ sizes: [8], trials: 5 }).filter(s => s.each_side === "0 adds, 5 edits")
  assert.ok(edits.trials.some(t => t.control.conflict && t.byId.conflict))
  const adds = collisions({ sizes: [83], trials: 5 }).filter(s => s.each_side === "5 adds, 0 edits")
  for (const s of adds) for (const t of s.trials) assert.equal(t.byId.conflict || t.control.conflict, false)
})

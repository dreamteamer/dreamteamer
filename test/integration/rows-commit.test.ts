// Tier 2 — publishing a row collection (`storage.format: csv`): pending changes are found per row by
// decoding each changed file at HEAD and on disk; `dt commit <c>/<id>` stages the file of each named row
// and is refused, with nothing staged, when that file holds a pending row it does not name; a verb that
// commits by itself is refused the same way, writing nothing; `changes` and `deriveEvents` give one
// event per row; with one row pending, `status`, `changes` and `commit --dry-run` open only that file.
// Generated data only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { seedOnce, workspace } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { Store } from "../../src/store/Store.ts"
import { rowStats, setRowCacheLimit } from "../../src/store/lib/rowFile.ts"
import { commitPending } from "../../src/changes/commitPending.ts"
import { recordChanges } from "../../src/changes/recordChanges.ts"
import { deriveEvents } from "../../src/changes/deriveEvents.ts"
import { statusCommand } from "../../src/statusCommand.ts"

const E = "ledger/entries"
const P = "ledger/papers"
const MONTHLY = { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" }
const seeded = seedOnce(() => {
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
          kind: { type: "string", enum: ["in", "out"] },
          papers: { type: P, many: true },
          pair: { type: E },
          memo: { type: "string" },
        },
      },
      notes: {
        storage: { format: "yaml" },
        ids: { from: "{{ name | slug }}" },
        fields: { name: { type: "string", required: true }, entry: { type: E } },
      },
    },
  })
  const s = fx.store
  for (const m of ["03", "04"]) s.add(P, { name: "p", date: `2026-${m}-01` })
  for (let i = 1; i <= 7; i++) {
    const m = i <= 4 ? "03" : i <= 6 ? "04" : "05"
    const papers = m === "05" ? [] : [`${P}/2026-${m}/p`]
    s.add(E, { name: `e${i}`, date: `2026-${m}-1${i}`, kind: "in", papers })
  }
  s.set(E, "2026-04/e6", { pair: `${E}/2026-03/e1` })
  s.add("notes", { name: "n1", entry: `${E}/2026-03/e1` })
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "seed"])
  return fx
})

const file = (fx: Fixture, c: string, container: string) =>
  path.join(fx.root, "data", c, `${container}.${c === E ? "entry" : "paper"}.csv`)
const bytes = (f: string) => fs.readFileSync(f, "utf8")
const head = (fx: Fixture) => fx.git(["rev-parse", "HEAD"])
const commits = (fx: Fixture) => Number(fx.git(["rev-list", "--count", "HEAD"]))
const dirty = (fx: Fixture) => fx.git(["status", "--porcelain", "-uall", "--", "data", "modules"])
/** `<verb> <collection>/<id>` for every row `dt commit --dry-run --json` would publish, sorted. */
const pending = (fx: Fixture, ...only: string[]) => {
  const r = fx.dt("commit", ...only, "--dry-run", "--json")
  assert.equal(r.code, 0, r.stderr)
  const rows = JSON.parse(r.stdout).flatMap(x => x.rows)
  for (const row of rows) assert.equal(row.fields, undefined, "a row's values are not printed")
  return rows.map(x => `${x.verb} ${x.collection}/${x.id}`).sort()
}
/** The refusal: names the rows left out, both ways on, and that nothing happened. */
const refused = (r, left: string[], done: RegExp) => {
  assert.notEqual(r.code, 0, r.stdout)
  for (const ref of left) assert.ok(r.stderr.includes(ref), `${ref} is named: ${r.stderr}`)
  assert.match(r.stderr, /dreamteamer commit .*separate git worktrees/)
  assert.match(r.stderr, done)
}

describe("pending rows", () => {
  test("commit --dry-run, status and changes name each row with its verb; a rename is its two ids", () => {
    const fx = seeded()
    fx.store.set(E, "2026-03/e1", { memo: "changed" })
    fx.store.add(E, { name: "e8", date: "2026-03-18", kind: "out" })
    fx.store.rm(E, "2026-05/e7")
    fx.store.rename(E, "2026-03/e3", "2026-03/e3b") // its paper's mirror follows: a set of the paper row
    assert.deepEqual(pending(fx), [
      `add ${E}/2026-03/e3b`,
      `add ${E}/2026-03/e8`,
      `rm ${E}/2026-03/e3`,
      `rm ${E}/2026-05/e7`,
      `set ${E}/2026-03/e1`,
      `set ${P}/2026-03/p`,
    ])
    assert.match(fx.dt("status").stdout, /pending: 6 record\(s\)/)
    const changes = JSON.parse(fx.dt("changes", "--json").stdout).events
    const by = Object.fromEntries(changes.map(c => [c.ref, c.change]))
    assert.deepEqual(by, {
      [`${E}/2026-03/e1`]: "updated",
      [`${E}/2026-03/e3`]: "deleted",
      [`${E}/2026-03/e3b`]: "created",
      [`${E}/2026-03/e8`]: "created",
      [`${E}/2026-05/e7`]: "deleted",
      [`${P}/2026-03/p`]: "updated",
    })
    assert.equal(changes.find(c => c.ref === `${E}/2026-03/e1`).path, `data/${E}/2026-03.entry.csv`)
  })

  test("with one row pending, status, changes and commit --dry-run open only that row's file", () => {
    const fx = seeded()
    fx.store.set(E, "2026-05/e7", { memo: "changed" })
    const ws = { ...fx.ws, extensions: [] }
    const log = console.log
    try {
      console.log = () => {}
      for (const [what, run] of [
        ["commit --dry-run", () => commitPending(new Store(fx.ws), { dryRun: true })],
        ["changes", () => recordChanges(new Store(fx.ws))],
        ["status", () => statusCommand(ws, [])],
      ] as const) {
        setRowCacheLimit(0) // nothing held from before: every file read is an open
        const before = rowStats().opens
        run()
        assert.equal(rowStats().opens - before, 1, `${what} opens the one changed file`)
      }
    } finally {
      console.log = log
      setRowCacheLimit(32 * 1024 * 1024)
    }
  })
})

describe("dt commit", () => {
  test("a file holding a pending row not named is refused, the index unchanged; naming both is one commit", () => {
    const fx = seeded()
    fx.store.set(E, "2026-03/e1", { memo: "mine" })
    fx.store.set(E, "2026-03/e2", { memo: "another session's" })
    const [was, status] = [head(fx), dirty(fx)]
    const r = fx.dt("commit", `${E}/2026-03/e1`)
    refused(r, [`${E}/2026-03/e2`, `dreamteamer commit ${E}/2026-03/e1 ${E}/2026-03/e2`], /Nothing was staged/)
    assert.equal(head(fx), was)
    assert.equal(fx.git(["diff", "--cached", "--name-only"]), "", "nothing staged")
    assert.equal(dirty(fx), status)
    const n = commits(fx)
    assert.equal(fx.dt("commit", `${E}/2026-03/e1`, `${E}/2026-03/e2`).code, 0)
    assert.equal(commits(fx), n + 1)
    assert.equal(dirty(fx), "")
  })

  test("naming the collection publishes every pending file of it in one commit", () => {
    const fx = seeded()
    fx.store.set(E, "2026-03/e1", { memo: "one" })
    fx.store.set(E, "2026-04/e5", { memo: "two" })
    fx.store.add(E, { name: "e9", date: "2026-06-01" })
    const n = commits(fx)
    const r = fx.dt("commit", E)
    assert.equal(r.code, 0, r.stderr)
    assert.equal(commits(fx), n + 1)
    assert.equal(dirty(fx), "")
  })

  test("a rename to another file commits both files and the files whose references it rewrote", () => {
    const fx = seeded()
    assert.equal(fx.dt("rename", `${E}/2026-03/e1`, "2026-04/e1x").code, 0)
    assert.equal(fx.store.read("notes", "n1").fields.entry, `${E}/2026-04/e1x`)
    const n = commits(fx)
    const r = fx.dt("commit", `${E}/2026-04/e1x`)
    assert.equal(r.code, 0, r.stderr)
    assert.equal(commits(fx), n + 1)
    assert.equal(dirty(fx), "", "both files, the paper's mirror, the pair and the note are published")
    assert.equal(fx.dt("check").code, 0)
  })

  test("a rename beside another removed row that is equal: the commit holds the add alone, never a guess", () => {
    const fx = seeded()
    const put = (month: string, id: string) =>
      fs.appendFileSync(file(fx, E, month), `${id},2026-03-01T09:00:00+02:00,twin,2026-03-01,,,,\n`)
    put("2026-03", "a1")
    put("2026-04", "a2")
    fx.git(["commit", "-qam", "twins"])
    for (const args of [
      ["rename", `${E}/2026-04/a2`, "2026-06/b"],
      ["rm", `${E}/2026-03/a1`],
      ["commit", `${E}/2026-06/b`, "-m", "b"],
    ]) {
      const r = fx.dt(...args)
      assert.equal(r.code, 0, `${args.join(" ")}: ${r.stderr}`)
    }
    assert.equal(fx.git(["show", "--format=", "--name-only", "HEAD"]), `data/${E}/2026-06.entry.csv`)
    assert.deepEqual(pending(fx), [`rm ${E}/2026-03/a1`, `rm ${E}/2026-04/a2`])
    // with one removal left that equals it, a rename is followed as ever
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "the rest"])
    assert.equal(fx.dt("rename", `${E}/2026-06/b`, "2026-07/c").code, 0)
    assert.equal(fx.dt("commit", `${E}/2026-07/c`, "-m", "c").code, 0)
    assert.equal(dirty(fx), "")
  })

  test("a rename is refused when a file it dirtied holds another session's pending row", () => {
    const fx = seeded()
    fx.store.set(E, "2026-04/e5", { memo: "another session's" })
    assert.equal(fx.dt("rename", `${E}/2026-03/e1`, "2026-04/e1x").code, 0)
    const was = dirty(fx)
    refused(fx.dt("commit", `${E}/2026-04/e1x`), [`${E}/2026-04/e5`], /Nothing was staged/)
    assert.equal(dirty(fx), was)
  })
})

describe("dt commit, an inverse partner", () => {
  test("the partner row is swept in, and refused when its file holds another session's pending row", () => {
    const fx = seeded()
    fx.store.set(E, "2026-04/e5", { papers: [] }) // the paper's mirror row in 2026-04 follows
    fx.store.add(P, { name: "q", date: "2026-04-02" }) // another session, the same paper file
    const was = dirty(fx)
    refused(fx.dt("commit", `${E}/2026-04/e5`), [`${P}/2026-04/q`], /Nothing was staged/)
    assert.equal(dirty(fx), was)
    fx.store.rm(P, "2026-04/q")
    assert.equal(fx.dt("commit", `${E}/2026-04/e5`).code, 0)
    assert.equal(dirty(fx), "", "the paper's mirror went with it")
  })
})

describe("a verb that commits by itself", () => {
  test("add-field, rename-field, rm-field and rename-value are refused over a pending row; nothing is written", () => {
    const fx = seeded()
    fx.store.set(E, "2026-04/e5", { memo: "another session's" })
    const src = path.join(fx.root, "modules", "default", "collections", `${E}.collection.yaml`)
    const files = [src, file(fx, E, "2026-03"), file(fx, E, "2026-04"), file(fx, E, "2026-05")]
    const kept = files.map(bytes)
    const was = head(fx)
    for (const args of [
      ["add-field", E, "--name", "extra", "--type", "string"],
      ["rename-field", E, "--name", "memo", "--to", "note"],
      ["rm-field", E, "--name", "memo"],
      ["rename-value", E, "kind", "in", "income"],
    ]) {
      refused(fx.dt(...args), [`${E}/2026-04/e5`], /Nothing was written/)
      assert.deepEqual(files.map(bytes), kept, `${args[0]} wrote nothing`)
      assert.equal(head(fx), was)
    }
  })

  /** The seeded ledger with `auto_commit` on, committed. */
  const auto = (): Fixture => {
    const fx = seeded()
    const pkg = path.join(fx.root, "package.json")
    const json = JSON.parse(bytes(pkg))
    json.dreamteamer.auto_commit = true
    fs.writeFileSync(pkg, JSON.stringify(json, null, "\t") + "\n")
    fx.git(["commit", "-qam", "auto_commit"])
    return fx // fx.store was opened before: it does not commit, as another session's would not
  }

  test("under auto_commit a write is refused when its file, or its inverse partner's, holds a pending row", () => {
    const fx = auto()
    fx.store.set(E, "2026-03/e2", { memo: "another session's" })
    fx.store.add(P, { name: "q", date: "2026-04-02" })
    const files = [file(fx, E, "2026-03"), file(fx, P, "2026-04")]
    const kept = files.map(bytes)
    const was = head(fx)
    refused(fx.dt("set", `${E}/2026-03/e1`, "memo=mine"), [`${E}/2026-03/e2`], /Nothing was written/)
    // e5's own file holds nothing pending; the paper it drops keeps its mirror in a file that does
    refused(fx.dt("set", `${E}/2026-04/e5`, "papers="), [`${P}/2026-04/q`], /Nothing was written/)
    assert.deepEqual(files.map(bytes), kept)
    assert.equal(head(fx), was)
  })

  test("under auto_commit a rename across files and setMany each commit every file they wrote", () => {
    const fx = auto()
    const n = commits(fx)
    const r = fx.dt("rename", `${E}/2026-03/e1`, "2026-04/e1x")
    assert.equal(r.code, 0, r.stderr)
    assert.equal(commits(fx), n + 1)
    const touched = fx.git(["show", "--name-only", "--format=", "HEAD"]).split("\n").sort()
    assert.deepEqual(touched, [
      `data/${E}/2026-03.entry.csv`,
      `data/${E}/2026-04.entry.csv`,
      `data/${P}/2026-03.paper.csv`,
      "data/notes/n1.note.yaml",
    ])
    assert.equal(dirty(fx), "")
    const s = new Store({ root: fx.root })
    assert.ok(s.autoCommit)
    s.setMany(
      E,
      new Map([
        ["2026-03/e2", { memo: "a" }],
        ["2026-05/e7", { memo: "b" }],
      ])
    )
    assert.equal(commits(fx), n + 2)
    assert.equal(dirty(fx), "")
  })
})

describe("changes since a commit", () => {
  test("deriveEvents and dt changes --since give one event per row from the two versions of each file", () => {
    const fx = seeded()
    const base = head(fx)
    const at = Number(fx.git(["show", "-s", "--format=%ct", base]))
    while (Math.floor(Date.now() / 1000) <= at) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    fx.store.set(E, "2026-03/e1", { memo: "changed" })
    fx.store.add(E, { name: "e8", date: "2026-03-18" })
    fx.store.rm(E, "2026-05/e7")
    assert.equal(fx.dt("commit").code, 0)
    const events = deriveEvents(fx.root, new Store(fx.ws).descriptors, base)
      .map(e => `${e.type} ${e.collection}/${e.id}`)
      .sort()
    assert.deepEqual(events, [
      `item-added ${E}/2026-03/e8`,
      `item-removed ${E}/2026-05/e7`,
      `item-updated ${E}/2026-03/e1`,
    ])
    const out = JSON.parse(fx.dt("changes", "--since", base, "--json").stdout).events
    assert.deepEqual(out.map(c => `${c.change} ${c.ref}`).sort(), [
      `created ${E}/2026-03/e8`,
      `deleted ${E}/2026-05/e7`,
      `updated ${E}/2026-03/e1`,
    ])
  })
})

describe("a .csv in a file collection's folder that is not a row file", () => {
  test("commit, changes, check and relocate answer as if it were not there, as before rows", () => {
    const fx = seeded()
    fs.writeFileSync(path.join(fx.root, "data", "notes", "export.note.csv"), "name,label\nx,y\n")
    assert.deepEqual(pending(fx), [])
    const changes = fx.dt("changes")
    assert.equal(changes.code, 0, changes.stderr)
    assert.doesNotMatch(fx.dt("check").stdout, /other format/)
    const r = fx.dt("relocate", "notes")
    assert.equal(r.code, 0, r.stderr)
  })
})

test("commit, changes and add-field name the row file they cannot read, and its line", () => {
  const fx = seeded()
  fs.appendFileSync(file(fx, E, "2026-03"), "<<<<<<< ours\n")
  for (const args of [["commit", "--dry-run"], ["changes"], ["add-field", E, "--name", "extra", "--type", "string"]]) {
    const r = fx.dt(...args)
    assert.notEqual(r.code, 0, args.join(" "))
    assert.match(r.stderr, /2026-03\.entry\.csv: line \d+: an unresolved merge conflict/, args.join(" "))
  }
})

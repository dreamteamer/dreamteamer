// Tier 2 — the past of one row (`storage.format: csv`): `history` is the commits that changed one of the
// row's values, its id matched literally, a rewritten line with no value changed left out, and a rename
// followed as `--follow` follows a file record's; `diff` is the row's changed fields in the shape a file
// record's diff has; `revert` restores the row alone; `created` is the row's own column, never its
// file's first commit. Generated data only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { seedOnce, workspace } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { history, historyDiff } from "../../src/api.ts"
import { Store } from "../../src/store/Store.ts"

const E = "ledger/entries"
const seeded = seedOnce(() => {
  const fx = workspace({
    namespaces: ["ledger"],
    collections: {
      [E]: {
        storage: { format: "csv" },
        ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
        fields: {
          name: { type: "string", required: true },
          date: { type: "date", required: true },
          memo: { type: "string" },
        },
      },
    },
  })
  let s = fx.store
  const commit = (subject: string) => {
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", subject])
  }
  // `axbbc` is what the id `a.b+c` matches when read as a pattern: its commits are not the row's
  s.add(E, { name: "a", date: "2026-03-01", memo: "one" }, { id: "2026-03/a.b+c" })
  s.add(E, { name: "x", date: "2026-03-02", memo: "one" }, { id: "2026-03/axbbc" })
  s.add(E, { name: "y", date: "2026-04-02", memo: "one" }, { id: "2026-04/y" })
  commit("c1 seed")
  s.set(E, "2026-03/axbbc", { memo: "two" })
  commit("c2 decoy")
  s.set(E, "2026-03/a.b+c", { memo: "two" })
  commit("c3 edit")
  const r = fx.dt("add-field", E, "--name", "note", "--type", "string") // every line gains a cell, no value changes
  assert.equal(r.code, 0, r.stderr)
  s = new Store(fx.ws) // the descriptor the verb compiled
  s.rename(E, "2026-03/a.b+c", "2026-04/a.b+d")
  commit("c5 rename")
  s.set(E, "2026-04/a.b+d", { memo: "three" })
  commit("c6 edit")
  return fx
})

const subjects = (fx: Fixture, id: string) => {
  const r = fx.dt("history", `${E}/${id}`, "--json")
  assert.equal(r.code, 0, r.stderr)
  return JSON.parse(r.stdout).map(c => c.subject)
}
const hashOf = (fx: Fixture, subject: string) => fx.git(["log", "--format=%H", `--grep=^${subject}$`])
const file = (fx: Fixture, month: string) => path.join(fx.root, "data", E, `${month}.entry.csv`)

describe("history of a row", () => {
  test("only the commits that changed its values, the id matched literally, through a rename to another file", () => {
    const fx = seeded()
    assert.match(fx.git(["log", "-1", "--format=%s", "HEAD~2"]), /add-field|note/, "the column commit is in the log")
    assert.deepEqual(subjects(fx, "2026-04/a.b+d"), ["c6 edit", "c5 rename", "c3 edit", "c1 seed"])
    assert.deepEqual(subjects(fx, "2026-03/axbbc"), ["c2 decoy", "c1 seed"])
    assert.deepEqual(subjects(fx, "2026-04/y"), ["c1 seed"], "a sibling of the renamed row keeps its own past")
    const api = history(fx.store, E, "2026-04/a.b+d")
    assert.deepEqual(Object.keys(api[0]).sort(), ["author", "date", "hash", "subject"])
    const text = fx.dt("history", `${E}/2026-04/a.b+d`).stdout.trim().split("\n")
    assert.equal(text.length, 4)
    assert.match(text[0], /^[0-9a-f]{7} {2}\d{4}-\d\d-\d\d {2}.+ {2}c6 edit$/)
  })

  test("a commit that only reorders the columns is not in a row's history", () => {
    const fx = seeded()
    const f = file(fx, "2026-04")
    const swap = (l: string) =>
      l
        .split(",")
        .map((c, i, a) => a[i === 1 ? 2 : i === 2 ? 1 : i])
        .join(",")
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").trimEnd().split("\n").map(swap).join("\n") + "\n")
    fx.git(["commit", "-qam", "c7 reorder"])
    assert.deepEqual(subjects(fx, "2026-04/y"), ["c1 seed"])
  })

  test("a row added in the commit that removed a similar, unrelated row has that commit alone", () => {
    const fx = seeded()
    fx.store.rm(E, "2026-04/y")
    fx.store.add(E, { name: "z", date: "2026-04-02", memo: "one" })
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "c7 replace"])
    assert.deepEqual(subjects(fx, "2026-04/z"), ["c7 replace"])
  })

  test("a row not committed yet has no history", () => {
    const fx = seeded()
    fx.store.add(E, { name: "new", date: "2026-04-09" })
    assert.match(fx.dt("history", `${E}/2026-04/new`).stdout, /no history for ledger\/entries\/2026-04\/new/)
  })
  test("a file past 1 MiB keeps its history: git's text is not cut at the default output buffer", () => {
    const fx = workspace({
      namespaces: ["ledger"],
      collections: {
        [E]: {
          storage: { format: "csv" },
          ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
          fields: { name: { type: "string" }, date: { type: "date" }, memo: { type: "string" } },
        },
      },
    })
    const lines = ["id,created,date,memo,name"]
    for (let i = 0; i < 12000; i++) lines.push(`r${i},,2026-03-01,${"m".repeat(80)} ${i},r${i}`)
    fs.mkdirSync(path.dirname(file(fx, "2026-03")), { recursive: true })
    fs.writeFileSync(file(fx, "2026-03"), `${lines.join("\n")}\n`)
    assert.ok(fs.statSync(file(fx, "2026-03")).size > 1024 * 1024)
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "big seed"])
    new Store(fx.ws).set(E, "2026-03/r5", { memo: "edited" })
    fx.git(["commit", "-qam", "big edit"])
    assert.deepEqual(subjects(fx, "2026-03/r5"), ["big edit", "big seed"])
  })
})

describe("diff of a row", () => {
  test("the fields of that row that changed in the commit, as a file record's diff shows them", () => {
    const fx = seeded()
    const r = fx.dt("diff", `${E}/2026-04/a.b+d`, "--json")
    assert.equal(r.code, 0, r.stderr)
    const out = JSON.parse(r.stdout)
    assert.deepEqual(Object.keys(out), ["hash", "path", "diff"])
    assert.equal(out.path, `data/${E}/2026-04.entry.csv`)
    assert.equal(
      out.diff,
      `--- a/data/${E}/2026-04.entry.csv\n+++ b/data/${E}/2026-04.entry.csv\n@@ 2026-04/a.b+d @@\n-memo: two\n+memo: three\n`
    )
    const c2 = hashOf(fx, "c2 decoy")
    assert.equal(historyDiff(fx.store, E, "2026-04/y", c2).diff, "", "a commit that left the row alone")
    assert.match(fx.dt("diff", `${E}/2026-04/y`, "--hash", c2).stdout, /^\(no change to data\/ledger\/entries\/2026-04/)
    const added = historyDiff(fx.store, E, "2026-04/a.b+d", hashOf(fx, "c5 rename")).diff
    assert.match(added, /^\+name: a$/m, "the commit that added the row shows every field added")
    assert.doesNotMatch(added, /^-[a-z]/m)
  })
})

describe("revert of a row", () => {
  test("restores that row as it was at the commit; every other line of the file is byte-identical", () => {
    const fx = seeded()
    const before = fs.readFileSync(file(fx, "2026-04"), "utf8").split("\n")
    const r = fx.dt("revert", `${E}/2026-04/a.b+d`, "--hash", hashOf(fx, "c5 rename"))
    assert.equal(r.code, 0, r.stderr)
    assert.match(r.stdout, /✔ reverted ledger\/entries\/2026-04\/a\.b\+d/)
    const after = fs.readFileSync(file(fx, "2026-04"), "utf8").split("\n")
    const row = (lines: string[]) => lines.findIndex(l => l.startsWith("a.b+d,"))
    assert.equal(after[row(after)].includes(",two,"), true, after[row(after)])
    assert.deepEqual(
      after.filter((_, i) => i !== row(after)),
      before.filter((_, i) => i !== row(before))
    )
    assert.match(fx.dt("revert", `${E}/2026-04/a.b+d`, "--hash", hashOf(fx, "c5 rename")).stdout, /already identical/)
  })

  test("refused as a file record's is: a commit without the row, no hash, a bad hash", () => {
    const fx = seeded()
    const f = fs.readFileSync(file(fx, "2026-04"), "utf8")
    const r = fx.dt("revert", `${E}/2026-04/a.b+d`, "--hash", hashOf(fx, "c3 edit"))
    assert.notEqual(r.code, 0)
    assert.match(r.stderr, /no content at [0-9a-f]+ for .*2026-04\.entry\.csv — nothing was reverted/)
    assert.match(fx.dt("revert", `${E}/2026-04/a.b+d`).stderr, /missing --hash/)
    assert.notEqual(fx.dt("revert", `${E}/2026-04/a.b+d`, "--hash", "--upload-pack=x").code, 0)
    assert.equal(fs.readFileSync(file(fx, "2026-04"), "utf8"), f, "nothing was written")
  })

  test("a revert that commits is refused while its file holds another pending row, and commits alone otherwise", () => {
    const fx = seeded()
    const pkg = { ...fx.ws.pkg, dreamteamer: { ...fx.ws.pkg.dreamteamer, auto_commit: true } }
    const auto = () => new Store({ root: fx.root, pkg })
    const c5 = hashOf(fx, "c5 rename")
    fx.store.set(E, "2026-04/y", { memo: "pending" })
    const f = fs.readFileSync(file(fx, "2026-04"), "utf8")
    assert.throws(() => auto().revert(E, "2026-04/a.b+d", c5), /ledger\/entries\/2026-04\/y.*separate git worktrees/s)
    assert.equal(fs.readFileSync(file(fx, "2026-04"), "utf8"), f, "undone")
    fx.git(["checkout", "--", "data"])
    assert.equal(auto().revert(E, "2026-04/a.b+d", c5).reverted, true)
    assert.match(fx.git(["log", "-1", "--format=%s"]), /^dreamteamer: ledger\/entries revert 2026-04\/a\.b\+d to /)
    assert.equal(fx.git(["status", "--porcelain", "--", "data"]), "")
  })
})

describe("created", () => {
  test("a row's created is its own column: two rows added in different commits differ; none stamped is none", async () => {
    const fx = seeded()
    fx.store.add(E, { name: "p", date: "2026-05-01" })
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "p"])
    await new Promise(r => setTimeout(r, 1100)) // the stamp is to the second
    fx.store.add(E, { name: "q", date: "2026-05-02" })
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", "q"])
    const created = (id: string) => JSON.parse(fx.dt("get", `${E}/${id}`, "--json").stdout).created
    assert.notEqual(created("2026-05/p"), created("2026-05/q"))
    // a row written by hand with no stamp: its file's first commit is not its creation
    fs.appendFileSync(file(fx, "2026-05"), "r,,r,2026-05-03,,\n")
    fx.git(["commit", "-qam", "r"])
    assert.equal(created("2026-05/r"), undefined)
    assert.equal(fx.store.addedDates(E).size, 0, "a file's dates are not its rows'")
    assert.equal(fx.store.pathAt(fx.store.descriptor(E), "2026-05/p", "HEAD"), null)
  })
})

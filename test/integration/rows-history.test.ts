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

// Every row of an import carries one `created`, so an equal one is no evidence that two rows are the same
// record. A rename is followed only from the ONE removed row whose every field equals the ONE added row's.
describe("a rename is followed only when one removed row equals one added row", () => {
  const AT = "2026-03-01T09:00:00+02:00"
  const line = (id: string, memo: string, name = id) => `${id},${AT},2026-03-01,${memo},${name},`
  /** Write a month's file whole, as an import or a script does. */
  const put = (fx: Fixture, month: string, ...lines: string[]) => {
    fs.mkdirSync(path.dirname(file(fx, month)), { recursive: true })
    fs.writeFileSync(file(fx, month), ["id,created,date,memo,name,pair", ...lines].join("\n") + "\n")
  }
  const commit = (fx: Fixture, subject: string) => {
    fx.git(["add", "-A"])
    fx.git(["commit", "-qm", subject])
  }
  const imported = seedOnce(() => {
    const fx = workspace({
      namespaces: ["ledger"],
      collections: {
        [E]: {
          storage: { format: "csv" },
          ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
          fields: {
            name: { type: "string" },
            date: { type: "date" },
            memo: { type: "string" },
            pair: { type: E },
          },
        },
      },
    })
    put(fx, "2026-03", line("qa", "one"), line("qb", "one"), line("qc", "one"))
    commit(fx, "import")
    put(fx, "2026-03", line("qa", "edited a"), line("qb", "one"), line("qc", "one"))
    commit(fx, "edit qa")
    put(fx, "2026-03", line("qa", "edited a"), line("qb", "one"), line("qc", "edited c"))
    commit(fx, "edit qc")
    return fx
  })
  const reopened = (fx: Fixture) => new Store(fx.ws)

  test("an unrelated row added with the removed row's created has that commit alone", () => {
    const fx = imported()
    put(fx, "2026-03", line("qb", "one"), line("qc", "edited c"), line("zz", "unrelated"))
    commit(fx, "replace")
    assert.deepEqual(subjects(fx, "2026-03/zz"), ["replace"])
    // `diff` and `revert` read the one id at the one commit, so they agree: the row begins there
    const d = historyDiff(reopened(fx), E, "2026-03/zz", hashOf(fx, "replace")).diff
    assert.match(d, /^\+memo: unrelated$/m)
    assert.doesNotMatch(d, /^-[a-z]/m)
    const r = fx.dt("revert", `${E}/2026-03/zz`, "--hash", hashOf(fx, "edit qa"))
    assert.match(r.stderr, /no content at/)
  })

  test("two removed rows share one created: the renamed one continues with its own past", () => {
    const fx = imported()
    put(fx, "2026-03", line("qb", "one"), line("zc", "edited c", "qc"))
    commit(fx, "remove qa, rename qc")
    assert.deepEqual(subjects(fx, "2026-03/zc"), ["remove qa, rename qc", "edit qc", "import"])
  })

  test("two equal removed rows and one equal added row, or one and two: neither is followed", () => {
    const fx = imported()
    put(fx, "2026-03", line("ta", "twin", "twin"), line("tb", "twin", "twin"), line("tc", "single", "single"))
    commit(fx, "twins")
    put(fx, "2026-03", line("tz", "twin", "twin"), line("s1", "single", "single"), line("s2", "single", "single"))
    commit(fx, "rename one")
    for (const id of ["tz", "s1", "s2"]) assert.deepEqual(subjects(fx, `2026-03/${id}`), ["rename one"], id)
    // the two candidates may be in two files
    put(fx, "2026-04", line("s3", "single", "single"))
    commit(fx, "another")
    put(fx, "2026-03", line("s2", "single", "single"))
    put(fx, "2026-04")
    put(fx, "2026-05", line("s4", "single", "single"))
    commit(fx, "two gone")
    assert.deepEqual(subjects(fx, "2026-05/s4"), ["two gone"])
  })

  test("`dt rename` is followed within a file, across two files, and for a row that references itself", () => {
    const fx = imported()
    const dt = (...a: string[]) => {
      const r = fx.dt(...a)
      assert.equal(r.code, 0, r.stderr)
    }
    dt("rename", `${E}/2026-03/qc`, "2026-03/zc")
    commit(fx, "within")
    assert.deepEqual(subjects(fx, "2026-03/zc"), ["within", "edit qc", "import"])
    dt("rename", `${E}/2026-03/zc`, "2026-04/zc")
    commit(fx, "across")
    assert.deepEqual(subjects(fx, "2026-04/zc"), ["across", "within", "edit qc", "import"])
    dt("set", `${E}/2026-04/zc`, `pair=${E}/2026-04/zc`)
    commit(fx, "itself")
    dt("rename", `${E}/2026-04/zc`, "2026-05/zd")
    commit(fx, "self rename")
    assert.equal(reopened(fx).read(E, "2026-05/zd").fields.pair, `${E}/2026-05/zd`)
    assert.deepEqual(subjects(fx, "2026-05/zd").slice(0, 3), ["self rename", "itself", "across"])
  })

  test("a rename and an edit of the row in one commit is not followed", () => {
    const fx = imported()
    put(fx, "2026-03", line("qa", "edited a"), line("qb", "one"), line("zc", "edited again", "qc"))
    commit(fx, "rename and edit")
    assert.deepEqual(subjects(fx, "2026-03/zc"), ["rename and edit"])
  })

  test("a new file that resembles another month's is not that month's: its rows begin in it", () => {
    const fx = imported()
    put(fx, "2026-04", line("qa", "new month"), line("qb", "one"), line("qc", "edited c"))
    commit(fx, "april")
    for (const id of ["qa", "qb", "qc"]) assert.deepEqual(subjects(fx, `2026-04/${id}`), ["april"], id)
  })

  test("a file moved by hand, and a renamed collection, keep each row's past", () => {
    const fx = imported()
    put(fx, "2026-03", line("ta", "twin", "twin"), line("tb", "twin", "twin"), line("qc", "edited c"))
    commit(fx, "twins")
    fx.git(["mv", file(fx, "2026-03"), file(fx, "2026-06")])
    commit(fx, "moved")
    assert.deepEqual(subjects(fx, "2026-06/qc"), ["moved", "edit qc", "import"])
    assert.deepEqual(subjects(fx, "2026-06/ta"), ["moved", "twins"], "equal rows of a moved file keep their ids")
    const r = fx.dt("rename", `collections/${E}`, "ledger/lines")
    assert.equal(r.code, 0, r.stderr)
    if (fx.git(["status", "--porcelain"])) commit(fx, "renamed")
    const h = JSON.parse(fx.dt("history", "ledger/lines/2026-06/qc", "--json").stdout).map(c => c.subject)
    assert.equal(h.length, 4, h.join(" ; "))
    assert.deepEqual(h.slice(1), ["moved", "edit qc", "import"])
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

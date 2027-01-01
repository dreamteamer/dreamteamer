// Tier 2 — the merge driver of a row collection (`storage.format: csv`), in real git repositories the
// test makes: `dt install` writes `.gitattributes` and registers `dt merge-file` in the clone's LOCAL
// config; `git merge` of two branches then merges a row file by row and by cell. Each clean merge equals
// a file-per-record control collection put through the same two branches; without the driver each
// scenario ends in a git conflict or in the driver's own result. Git runs with its global config pointed
// at a temp file, and the engine checkout's config and the user's global config are compared byte for
// byte before and after. Generated data only.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync, spawnSync } from "node:child_process"
import { ENGINE_ROOT, seedOnce, workspace, SPAWN_TIMEOUT_MS, compileQuietly } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { Store } from "../../src/store/Store.ts"
import { setRowCacheLimit } from "../../src/store/lib/rowFile.ts"

setRowCacheLimit(0) // every Store below reads the files git just checked out, never a cached copy

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dt-merge-driver-"))
const GLOBAL = path.join(TMP, "gitconfig")
fs.writeFileSync(GLOBAL, "")
const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: GLOBAL,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "dreamteamer test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "dreamteamer test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
}
const DRIVER = `'${process.execPath}' '${BIN}' merge-file %O %A %B`
const KEY = "merge.dreamteamer-rows.driver"

const readOrNull = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f) : null)
const engineConfig = path.join(
  execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: ENGINE_ROOT })
    .toString()
    .trim(),
  "config"
)
const userGlobals = [
  process.env.GIT_CONFIG_GLOBAL,
  path.join(os.homedir(), ".gitconfig"),
  path.join(os.homedir(), ".config", "git", "config"),
].filter(Boolean) as string[]
const before = [engineConfig, ...userGlobals].map(readOrNull)
after(() => {
  assert.deepEqual([engineConfig, ...userGlobals].map(readOrNull), before, "a git config outside the fixtures changed")
  assert.equal(fs.readFileSync(GLOBAL, "utf8"), "", "nothing was written to the global config")
  fs.rmSync(TMP, { recursive: true, force: true })
})

const run = (cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = ENV) => {
  const r = spawnSync(cmd, args, { cwd, env, encoding: "utf8", timeout: SPAWN_TIMEOUT_MS })
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` }
}
const g = (cwd: string, ...args: string[]) => {
  const r = run("git", args, cwd)
  assert.equal(r.code, 0, `git ${args.join(" ")}: ${r.out}`)
  return r.out.trim()
}
const dtx = (cwd: string, ...args: string[]) => run(process.execPath, [BIN, ...args], cwd)

const E = "ledger/entries"
const C = "ledger/control"
const FIELDS = {
  name: { type: "string", required: true },
  date: { type: "date", required: true },
  kind: { type: "string", enum: ["in", "out"] },
  memo: { type: "string" },
}
const MONTHLY = { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" }
const LINE = "data/ledger/entries/**/*.entry.csv merge=dreamteamer-rows"

const plain = seedOnce(() => {
  const fx = workspace({
    namespaces: ["ledger"],
    collections: {
      [E]: { storage: { format: "csv" }, ids: MONTHLY, fields: FIELDS },
      [C]: { storage: { format: "yaml" }, ids: MONTHLY, fields: FIELDS },
    },
  })
  for (const c of [E, C])
    for (let i = 1; i <= 5; i++)
      fx.store.add(c, { name: `e${i}`, date: i < 5 ? `2026-03-0${i}` : "2026-04-01", kind: "in" })
  g(fx.root, "add", "-A")
  g(fx.root, "commit", "-qm", "seed")
  return fx
})
const installed = seedOnce(() => {
  const fx = plain()
  const r = dtx(fx.root, "install")
  assert.equal(r.code, 0, r.out)
  return fx
})

const entries = (fx: Fixture) => path.join(fx.root, "data", "ledger", "entries")
const files = (fx: Fixture) =>
  Object.fromEntries(fs.readdirSync(entries(fx)).map(f => [f, fs.readFileSync(path.join(entries(fx), f), "utf8")]))
/** Every record of a collection as `[id, fields]` less `created`, by id — the compiled schema first, as a merge may change it. */
const data = (fx: Fixture, c: string) => {
  compileQuietly(fx.ws)
  // `created` is the clock at each write, which two collections written one after the other do not share
  return [...new Store(fx.ws).readAll(c)]
    .map(({ id, fields: { created, ...f } }) => [id, f])
    .sort(([a], [b]) => (a < b ? -1 : 1))
}

type Op = (fx: Fixture) => void
/** The same write on the row collection and on its file-per-record control. */
const both =
  (f: (s: Store, c: string) => void): Op =>
  fx => {
    const s = new Store(fx.ws)
    for (const c of [E, C]) f(s, c)
  }
/** Branch `a` and branch `b` from the seed, one write each, then `git merge a` on `b`. */
function merge(fx: Fixture, a: Op, b: Op, env: NodeJS.ProcessEnv = ENV) {
  const base = g(fx.root, "rev-parse", "HEAD")
  for (const [branch, op] of [
    ["a", a],
    ["b", b],
  ] as const) {
    g(fx.root, "checkout", "-qb", branch, base)
    op(fx)
    g(fx.root, "add", "-A")
    g(fx.root, "commit", "-qm", branch, "--allow-empty")
  }
  return run("git", ["merge", "--no-edit", "a"], fx.root, env)
}
const unmerged = (fx: Fixture) => g(fx.root, "diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean)

const SCENARIOS: Record<string, { a: Op; b: Op; clash?: string }> = {
  "adjacent adds in one file": {
    a: both((s, c) => s.add(c, { name: "e6", date: "2026-03-06", kind: "in" })),
    b: both((s, c) => s.add(c, { name: "e7", date: "2026-03-07", kind: "out" })),
  },
  // the one a line merge also settles: without the driver it must land on the driver's very bytes
  "two rows far apart in one file": {
    a: both((s, c) => s.set(c, "2026-03/e1", { memo: "memo-a" })),
    b: both((s, c) => s.set(c, "2026-03/e4", { kind: "out" })),
  },
  "two different fields of one row": {
    a: both((s, c) => s.set(c, "2026-03/e1", { memo: "memo-a" })),
    b: both((s, c) => s.set(c, "2026-03/e1", { kind: "out" })),
  },
  "a field added on one branch, rows written on the other": {
    a: fx => {
      for (const c of [E, C]) assert.equal(dtx(fx.root, "add-field", c, "--name", "note").code, 0)
      both((s, c) => s.set(c, "2026-03/e2", { note: "note-a" }))(fx)
    },
    b: both((s, c) => {
      s.add(c, { name: "e8", date: "2026-03-08", kind: "in" })
      s.set(c, "2026-03/e3", { memo: "memo-b" })
    }),
  },
  "a file emptied on one branch, a row edited on the other": {
    a: both((s, c) => ["e1", "e2", "e3", "e4"].forEach(id => s.rm(c, `2026-03/${id}`))),
    b: both((s, c) => {
      s.set(c, "2026-03/e1", { memo: "memo-b" })
      s.add(c, { name: "e9", date: "2026-03-09", kind: "in" })
    }),
    clash: "e1",
  },
  "a true clash: one cell, two values": {
    a: both((s, c) => s.set(c, "2026-03/e2", { memo: "memo-a" })),
    b: both((s, c) => s.set(c, "2026-03/e2", { memo: "memo-b" })),
    clash: "e2",
  },
}

describe("dt install registers the merge driver", () => {
  test("one .gitattributes line per row collection, the driver in the LOCAL config, idempotent", () => {
    const fx = installed()
    assert.equal(g(fx.root, "config", "--local", "--get", KEY), DRIVER)
    assert.equal(dtx(fx.root, "install").code, 0)
    const attrs = fs.readFileSync(path.join(fx.root, ".gitattributes"), "utf8").split("\n")
    assert.deepEqual(
      attrs.filter(l => l.includes("merge=")),
      [LINE],
      "one line, for the row collection only"
    )
    assert.equal(
      g(fx.root, "check-attr", "merge", "data/ledger/entries/2026-03.entry.csv"),
      "data/ledger/entries/2026-03.entry.csv: merge: dreamteamer-rows"
    )
  })

  test("a module-owned repository gets its own line and its own entry", () => {
    const fx = workspace({ compile: false })
    const mod = path.join(fx.root, "modules", "clinic")
    fs.mkdirSync(path.join(mod, "collections"), { recursive: true })
    fs.writeFileSync(
      path.join(mod, "package.json"),
      JSON.stringify({ name: "clinic", version: "1.0.0", dreamteamer: {} })
    )
    fs.writeFileSync(
      path.join(mod, "collections", "visits.collection.yaml"),
      'name: visits\nstorage:\n  format: csv\n  owner: module\nids:\n  from: "{{ date | date:YYYY-MM }}/{{ name | slug }}"\nfields:\n  name:\n    type: string\n    required: true\n  date:\n    type: date\n    required: true\n'
    )
    g(mod, "init", "-q")
    g(mod, "add", "-A")
    g(mod, "commit", "-qm", "clinic")
    assert.equal(dtx(fx.root, "compile").code, 0)
    g(fx.root, "add", "-A")
    g(fx.root, "commit", "-qm", "fixture")
    const r = dtx(fx.root, "install")
    assert.equal(r.code, 0, r.out)
    assert.match(
      fs.readFileSync(path.join(mod, ".gitattributes"), "utf8"),
      /^data\/visits\/\*\*\/\*\.visit\.csv merge=dreamteamer-rows$/m
    )
    assert.equal(g(mod, "config", "--local", "--get", KEY), DRIVER)
    assert.doesNotMatch(String(readOrNull(path.join(fx.root, ".gitattributes")) ?? ""), /visit/)
    assert.equal(
      run("git", ["config", "--local", "--get", KEY], fx.root).code,
      1,
      "the workspace clone holds no row collection"
    )
  })

  test("a linked worktree leaves the shared entry alone while its paths exist, and rewrites one whose path is gone", () => {
    const fx = installed()
    const wt = path.join(fx.root, ".worktrees", "a")
    g(fx.root, "worktree", "add", "-q", "-b", "wt-a", wt, "HEAD")
    fs.mkdirSync(path.join(wt, "node_modules"))
    fs.symlinkSync(
      fs.realpathSync(path.join(fx.root, "node_modules", "dreamteamer")),
      path.join(wt, "node_modules", "dreamteamer")
    )
    const elsewhere = path.join(TMP, "another engine.js")
    fs.writeFileSync(elsewhere, "")
    const other = `'${process.execPath}' '${elsewhere}' merge-file %O %A %B`
    g(fx.root, "config", "--local", KEY, other)
    let r = dtx(wt, "install")
    assert.equal(r.code, 0, r.out)
    assert.equal(g(fx.root, "config", "--local", "--get", KEY), other, "a live entry is not repointed")
    fs.rmSync(elsewhere)
    const doc = JSON.parse(dtx(fx.root, "doctor", "--json").out)
    const row = doc.capabilities.find(c => c.name === "row collections").checks[0]
    assert.equal(row.state, "warn")
    assert.match(row.detail, /no longer exists/)
    assert.equal(row.fix, "dt install")
    r = dtx(wt, "install")
    assert.equal(r.code, 0, r.out)
    assert.equal(g(fx.root, "config", "--local", "--get", KEY), DRIVER, "an entry whose path is gone is rewritten")
  })
})

describe("dt doctor reports, and writes nothing", () => {
  test("no driver entry, then a leftover temp file with the command that removes it", () => {
    const fx = plain()
    const tmp = path.join(entries(fx), ".2026-03.entry.csv.tmp-4242")
    fs.writeFileSync(tmp, "id\n")
    const status = g(fx.root, "status", "--porcelain", "--ignored")
    const config = fs.readFileSync(path.join(fx.root, ".git", "config"))
    const r = dtx(fx.root, "doctor", "--json")
    assert.equal(r.code, 0, r.out)
    const checks = JSON.parse(r.out).capabilities.find(c => c.name === "row collections").checks
    assert.equal(checks[0].state, "warn")
    assert.match(checks[0].detail, /not registered/)
    assert.equal(checks[0].fix, "dt install")
    const left = checks.find(c => c.label === "leftover temp file")
    assert.equal(left.fix, `rm '${tmp}'`)
    assert.ok(fs.existsSync(tmp), "doctor removed nothing")
    assert.equal(g(fx.root, "status", "--porcelain", "--ignored"), status)
    assert.deepEqual(fs.readFileSync(path.join(fx.root, ".git", "config")), config, "doctor registered nothing")
    const ok = JSON.parse(dtx(installed().root, "doctor", "--json").out).capabilities.find(
      c => c.name === "row collections"
    )
    assert.equal(ok.checks[0].state, "ok")
  })
})

describe("dt merge-file", () => {
  test("is plumbing that opens no workspace: run outside any, it merges three files and writes the result over the second", () => {
    const dir = fs.mkdtempSync(path.join(TMP, "loose-"))
    const w = (n: string, t: string) => (fs.writeFileSync(path.join(dir, n), t), n)
    const r = dtx(
      dir,
      "merge-file",
      w("o", "id,memo\na,x\n"),
      w("a", "id,memo\na,x\nb,y\n"),
      w("b", "id,memo\na,x\nc,z\n")
    )
    assert.equal(r.code, 0, r.out)
    assert.equal(fs.readFileSync(path.join(dir, "a"), "utf8"), "id,memo\na,x\nb,y\nc,z\n")
    const clash = dtx(
      dir,
      "merge-file",
      w("o", "id,memo\na,x\n"),
      w("a", "id,memo\na,secret-1\n"),
      w("b", "id,memo\na,secret-2\n")
    )
    assert.equal(clash.code, 1)
    assert.match(clash.out, /row a: memo/)
    assert.doesNotMatch(clash.out, /secret/, "no cell value is printed")
  })
})

describe("git merge of two branches", () => {
  for (const [name, sc] of Object.entries(SCENARIOS))
    test(name, () => {
      const fx = installed()
      const r = merge(fx, sc.a, sc.b)
      const merged = files(fx)
      if (sc.clash) {
        assert.notEqual(r.code, 0, "git reports the conflict")
        assert.match(r.out, new RegExp(`row ${sc.clash}: `), "the driver names the row")
        assert.doesNotMatch(r.out, /memo-[ab]/, "and prints no value")
        assert.match(merged["2026-03.entry.csv"], new RegExp(`<<<<<<< ours[^]*\\n${sc.clash},[^]*>>>>>>> theirs`))
        assert.ok(
          unmerged(fx).some(f => f.startsWith("data/ledger/control/")),
          "the control conflicts too"
        )
        const check = dtx(fx.root, "check")
        assert.notEqual(check.code, 0)
        assert.match(check.out, /2026-03\.entry\.csv[^]*line \d+: an unresolved merge conflict/)
        if (sc.clash === "e1") {
          assert.match(merged["2026-03.entry.csv"], /^e9,/m, "what merged cleanly is kept")
          assert.doesNotMatch(merged["2026-03.entry.csv"], /^e[234],/m)
        }
      } else {
        assert.equal(r.code, 0, r.out)
        assert.deepEqual(data(fx, E), data(fx, C), "the merged rows equal the file-per-record control")
      }
      // the same two branches with no driver registered: git's own merge of the lines
      const bare = plain()
      const t = merge(bare, sc.a, sc.b)
      if (sc.clash || t.code !== 0) return assert.notEqual(t.code, 0)
      assert.deepEqual(files(bare), merged, "a clean line merge equals the driver's result")
      assert.equal(dtx(bare.root, "check").code, 0)
    })

  test("with only git on PATH — no node, no dt — the driver still runs", () => {
    const fx = installed()
    const bin = fs.mkdtempSync(path.join(TMP, "path-"))
    const real = fs.realpathSync(execFileSync("sh", ["-c", "command -v git"]).toString().trim())
    fs.symlinkSync(real, path.join(bin, "git"))
    const sc = SCENARIOS["adjacent adds in one file"]
    const r = merge(fx, sc.a, sc.b, { ...ENV, PATH: bin })
    assert.deepEqual(fs.readdirSync(bin), ["git"])
    assert.equal(r.code, 0, r.out)
    assert.match(files(fx)["2026-03.entry.csv"], /^e6,[^]*^e7,/m)
  })
})

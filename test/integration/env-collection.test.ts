// The tenth system collection (cr-dt-011, ESI Q1: the operator raised the budget to ten): a fresh
// workspace compiles `env` from the engine itself, internal, with its five kinds and the fields the
// engine computes on read declared virtual — so no record file can ever carry them. A module ships its
// items as `env-items/<id>.item.yaml` (ESI D16); the old folder `env-setup-items/` is refused by name.
// An item's id is its key in capitals, or a lowercase slug (ESI D17), and an uppercase id reads end to end.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, writeModule, installFixture, ENGINE_ROOT } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"
import { fieldsOf } from "../../src/record/descriptor.ts"
import { openWorkspace } from "../../src/api.ts"
import { Store } from "../../src/store/Store.ts"
import { withComputed } from "../../src/setup/items/snapshot.ts"
import { recordResolver } from "../../src/records/lib/recordResolver.ts"

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const NINE = [
  "agents",
  "collections",
  "command-bindings",
  "commands",
  "mixins",
  "modules",
  "repos",
  "skills",
  "ui-views",
]

/** dt in a fixture, with its own HOME under the fixture and only the env given. */
const dtWith = (root: string, env: Record<string, string>, ...args: string[]) => {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    env: { PATH: process.env.PATH ?? "", HOME: path.join(root, ".home"), ...env },
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }
}

test("cr-dt-011 A8: a fresh workspace lists ten system collections, env the tenth", () => {
  const f = workspace()
  const listed = JSON.parse(f.dt("list", "collections", "--json").stdout)
  const system = listed
    .filter(c => c.compiled?.module === "dreamteamer")
    .map(c => c.name)
    .sort()
  assert.deepEqual(system, [...NINE, "env"].sort())
  const d = f.store.descriptor("env")
  assert.equal(d.title, "Env")
  assert.equal(d.internal, true)
  assert.equal(d.storage.path, "env-items")
  assert.equal(d.storage.suffix, "item")
  assert.ok(d.display?.nav?.icon, "it draws an icon in the rail")
  const fields = fieldsOf(d)
  assert.deepEqual(fields.kind.enum, ["env-var", "path", "tool", "cache", "permission"])
  for (const v of ["state", "detail", "verified", "next"]) assert.equal(fields[v]?.virtual, true, v)
  assert.equal(fields.module, undefined, "module gives way to modules")
  for (const v of ["modules", "units", "checks", "env"])
    assert.equal(fields[v]?.derived, true, `${v} is built by compile`)
  for (const a of ["name", "needed", "unit", "check", "action", "download", "builds", "grants_to", "values"])
    assert.ok(fields[a] && !fields[a].virtual && !fields[a].derived, `${a} is authored`)
})

test("cr-dt-011 A8: the engine ships exactly three commands and three bindings, and a fourth binding fails the budget", () => {
  const f = workspace()
  const own = (c: string) =>
    JSON.parse(f.dt("list", c, "--json").stdout)
      .filter(r => r.$file?.includes(`${c}/setup`) || r.id?.startsWith("setup"))
      .map(r => r.id)
      .sort()
  assert.deepEqual(own("commands"), ["setup/doctor", "setup/run", "setup/status"])
  assert.deepEqual(own("command-bindings"), ["setup-doctor--env", "setup-run--env", "setup-status--env"])
  assert.equal(fs.readdirSync(path.join(ENGINE_ROOT, "commands", "setup")).length, 3)
  assert.equal(fs.readdirSync(path.join(ENGINE_ROOT, "command-bindings")).length, 3)
  // the budget is a gate: a copy of the engine's measured tree with a fourth binding fails metrics --check
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "dt-metrics-"))
  try {
    for (const p of [
      "scripts/metrics.ts",
      "metrics.json",
      "src",
      "collections",
      "skills",
      "agents",
      "commands",
      "command-bindings",
    ])
      fs.cpSync(path.join(ENGINE_ROOT, p), path.join(copy, p), { recursive: true })
    const check = () =>
      spawnSync(process.execPath, [path.join(copy, "scripts", "metrics.ts"), "--check"], { encoding: "utf8" })
    assert.equal(check().status, 0, check().stdout)
    fs.writeFileSync(
      path.join(copy, "command-bindings", "setup-extra--env.command-binding.yaml"),
      "command: commands/setup/run\ncollection: collections/env\nscope: collection\n"
    )
    const over = check()
    assert.notEqual(over.status, 0)
    assert.match(over.stdout, /✖ surface\.command-bindings\s+4 \/\s+3/)
  } finally {
    fs.rmSync(copy, { recursive: true, force: true })
  }
})

test("cr-dt-011 old folder refused: a package whose items sit under env-setup-items/ is refused naming env-items, and ships nothing", () => {
  const f = workspace({ compile: false })
  const kit = writeModule(f.root, "kit")
  fs.mkdirSync(path.join(kit, "env-setup-items"), { recursive: true })
  fs.writeFileSync(
    path.join(kit, "env-setup-items", "kit-home.env-setup-item.yaml"),
    dump({ name: "Kit home", kind: "path", env: "KIT_HOME" })
  )
  const c = dtWith(f.root, {}, "compile")
  assert.notEqual(c.code, 0, c.stdout)
  const said = c.stderr + c.stdout
  assert.match(said, /modules\/kit\/env-setup-items/, said)
  assert.match(said, /env-items\/<id>\.item\.yaml/, said)
  assert.equal(fs.existsSync(path.join(f.root, ".dreamteamer", "env-items")), false, "nothing shipped")
  // moved to the new folder and name, the same item compiles
  fs.rmSync(path.join(kit, "env-setup-items"), { recursive: true })
  fs.mkdirSync(path.join(kit, "env-items"), { recursive: true })
  fs.writeFileSync(path.join(kit, "env-items", "KIT_HOME.item.yaml"), dump({ name: "Kit home", kind: "path" }))
  const ok = dtWith(f.root, {}, "compile")
  assert.equal(ok.code, 0, ok.stderr + ok.stdout)
  assert.ok(fs.existsSync(path.join(f.root, ".dreamteamer", "env-items", "KIT_HOME.item.yaml")))
})

test("cr-dt-011 uppercase id end to end: env/FILES_FOLDER reads through get, a filtered list, next --json and the resolver, its case kept", async () => {
  const f = workspace({ compile: false })
  const own = path.join(f.root, "modules", "default", "env-items")
  fs.mkdirSync(own, { recursive: true })
  fs.writeFileSync(
    path.join(own, "FILES_FOLDER.item.yaml"),
    dump({ name: "Files folder", description: "Where the files live", kind: "path", reference: true })
  )
  const c = dtWith(f.root, {}, "compile")
  assert.equal(c.code, 0, c.stderr + c.stdout)
  const env = { FILES_FOLDER: f.root }

  const got = JSON.parse(dtWith(f.root, env, "get", "env/FILES_FOLDER", "--json").stdout)
  assert.equal(got.id, "FILES_FOLDER")
  assert.equal(got.env, "FILES_FOLDER", "the compiled record's env is its id")
  assert.equal(got.state, "ready")
  assert.deepEqual(got.modules, ["default"])

  const where = dtWith(f.root, env, "list", "env", "--where", '{"id":{"_eq":"FILES_FOLDER"}}', "--json")
  assert.equal(where.code, 0, where.stderr)
  assert.deepEqual(
    JSON.parse(where.stdout).map(r => [r.id, r.state]),
    [["FILES_FOLDER", "ready"]]
  )
  const lower = dtWith(f.root, env, "list", "env", "--where", '{"id":{"_eq":"files_folder"}}', "--json")
  assert.deepEqual(JSON.parse(lower.stdout), [], "the id keeps its case")

  const runOf = (e: Record<string, string>) =>
    JSON.parse(dtWith(f.root, e, "next", "env/FILES_FOLDER", "--json").stdout).commands.find(
      x => x.name === "setup/run"
    )
  assert.deepEqual(runOf({}).eligible, ["FILES_FOLDER"], "unset: /setup:run is available")
  assert.deepEqual(runOf(env).done, ["FILES_FOLDER"], "set: /setup:run is done")

  // the binding resolver itself, with the reader installed: the ref keeps its case
  const saved = process.env.FILES_FOLDER
  process.env.FILES_FOLDER = f.root
  try {
    const ws = await openWorkspace(f.root)
    const store = new Store(ws)
    withComputed(store, ws)
    const target = recordResolver(store)("env/FILES_FOLDER")
    assert.equal(target?.id, "FILES_FOLDER")
    assert.equal(target?.state, "ready")
    assert.equal(recordResolver(store)("env/files_folder"), null)
  } finally {
    if (saved === undefined) delete process.env.FILES_FOLDER
    else process.env.FILES_FOLDER = saved
  }
})

test("cr-dt-011 no old kind shipped: no file the engine ships names env-setup-items, and dt list env --json rows carry modules", () => {
  const hits: string[] = []
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (/env-setup-item/.test(e.name) || fs.readFileSync(p, "utf8").includes("env-setup-items"))
        hits.push(path.relative(ENGINE_ROOT, p))
    }
  }
  for (const d of ["commands", "command-bindings", "skills", "collections"]) walk(path.join(ENGINE_ROOT, d))
  assert.deepEqual(hits, [])

  const f = workspace({ compile: false })
  installFixture(f.root, "setup-items-five-kinds")
  const c = dtWith(f.root, {}, "compile")
  assert.equal(c.code, 0, c.stderr + c.stdout)
  // the engine's own descriptor gives the person nothing to fix: no inflector warning about `env`
  assert.doesNotMatch(c.stderr + c.stdout, /collection env:/)
  const rows = JSON.parse(dtWith(f.root, {}, "list", "env", "--json").stdout)
  assert.equal(rows.length, 5, JSON.stringify(rows))
  for (const r of rows) {
    assert.deepEqual(r.modules, ["@synthetic/five-kinds"], r.id)
    assert.deepEqual(r.units, ["five"], r.id)
    assert.equal(r.unit, "five", r.id)
    assert.equal(r.module, undefined, r.id)
  }
  // `dt add env` is refused as hand-authored, and names the folder compile reads, never `env/`
  const add = dtWith(f.root, {}, "add", "env", "SOME_KEY")
  assert.notEqual(add.code, 0)
  assert.match(add.stderr + add.stdout, /env-items\/[^ ]*\.item\.yaml/)
  assert.doesNotMatch(add.stderr + add.stdout, /\/env\/[^ ]*\.item\.yaml/)
})

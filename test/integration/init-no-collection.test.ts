// Tier 2 — `dt init` seeds NO collection. What a workspace keeps is its owner's to say: a starter
// collection took a name (`notes`) that a module may own, and `dt install` of that module was then
// refused in every new workspace. Held here: a fresh workspace has zero collections of its own and is
// clean in every gate, before and after a clone; a module that ships one installs; and a workspace that
// already has the old starter keeps it, file and records, byte for byte.
import { test, describe, after, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync, spawnSync } from "node:child_process"
import { ENGINE_ROOT, SPAWN_TIMEOUT_MS } from "../helpers/ws.ts"
import { buildRegistry } from "../fixtures/registry/build.ts"

const VERSION = JSON.parse(fs.readFileSync(path.join(ENGINE_ROOT, "package.json"), "utf8")).version
const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dt-init-none-")))
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }))
let REG: string
before(() => {
  REG = buildRegistry()
})

const ENV = {
  ...process.env,
  GIT_CEILING_DIRECTORIES: path.dirname(SANDBOX),
  GIT_AUTHOR_NAME: "dreamteamer test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "dreamteamer test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
  npm_config_registry: "http://127.0.0.1:9",
}
const git = (root: string, args: string[]) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", env: ENV }).trim()
const dt = (root: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: root,
    env: ENV,
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT_MS,
    killSignal: "SIGKILL",
  })
  return { code: r.status, out: `${r.stdout}${r.stderr}` }
}
const link = (root: string) => {
  fs.mkdirSync(path.join(root, "node_modules"), { recursive: true })
  fs.symlinkSync(ENGINE_ROOT, path.join(root, "node_modules", "dreamteamer"), "dir")
}
let n = 0
/** A folder whose engine is declared and linked, so `dt init` runs no npm; `workspace_module` when given. */
const folder = (block?: Record<string, unknown>) => {
  const root = path.join(SANDBOX, `ws-${++n}`)
  fs.mkdirSync(root)
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "fresh",
      private: true,
      version: "0.0.1",
      dependencies: { dreamteamer: VERSION },
      ...(block ? { dreamteamer: block } : {}),
    })
  )
  link(root)
  return root
}
/** Every file in the folder a person could have written: not .git, not node_modules, not the runtime. */
const sources = (root: string, rel = ""): string[] =>
  fs
    .readdirSync(path.join(root, rel), { withFileTypes: true })
    .filter(e => ![".git", "node_modules", ".dreamteamer"].includes(e.name))
    .flatMap(e => (e.isDirectory() ? sources(root, path.join(rel, e.name)) : [path.join(rel, e.name)]))
    .sort()
const descriptors = (root: string) => sources(root).filter(f => f.endsWith(".collection.yaml"))
/** The collections the engine itself does not ship, as the compiled workspace knows them. */
const own = (root: string) =>
  (JSON.parse(dt(root, "list", "collections", "--json").out) as { id: string; internal?: boolean }[]).filter(
    c => !c.internal
  )

describe("a fresh workspace", () => {
  test("has no collection of its own, warns of nothing, and is clean in every gate", () => {
    const root = folder()
    const r = dt(root, "init")
    assert.equal(r.code, 0, r.out)
    assert.doesNotMatch(r.out, /⚠/, r.out)
    assert.deepEqual(descriptors(root), [])
    assert.deepEqual(own(root), [])
    assert.ok(fs.statSync(path.join(root, "modules/default/collections")).isDirectory(), "where the first one goes")
    assert.deepEqual(git(root, ["show", "--name-only", "--format=", "HEAD"]).split("\n").sort(), [
      ".env.example",
      ".gitignore",
      ".vscode/extensions.json",
      "modules/default/package.json",
      "package.json",
    ])
    const check = dt(root, "check")
    assert.equal(check.code, 0, check.out)
    assert.equal(git(root, ["status", "--porcelain"]), "")
  })

  test("its clone, where git kept none of the empty folders, compiles without a warning", () => {
    const root = folder()
    assert.equal(dt(root, "init").code, 0)
    const clone = path.join(SANDBOX, `clone-${++n}`)
    git(SANDBOX, ["clone", "-q", root, clone])
    assert.deepEqual(fs.readdirSync(path.join(clone, "modules/default")), ["package.json"])
    link(clone)
    const c = dt(clone, "compile")
    assert.equal(c.code, 0, c.out)
    assert.doesNotMatch(c.out, /⚠/, c.out)
    assert.equal(dt(clone, "check").code, 0)
  })

  test("the workspace's own module is still warned about when its folders are misnamed", () => {
    const root = folder()
    assert.equal(dt(root, "init").code, 0)
    const wm = path.join(root, "modules/default")
    for (const d of fs.readdirSync(wm, { withFileTypes: true }))
      if (d.isDirectory()) fs.rmSync(path.join(wm, d.name), { recursive: true })
    fs.mkdirSync(path.join(wm, "docs"))
    assert.match(dt(root, "compile").out, /module "default".*contributed no recognised sources/)
    fs.rmSync(path.join(wm, "docs"), { recursive: true })
    fs.writeFileSync(path.join(wm, "recipes.collection.yaml"), "name: recipes\n")
    assert.match(dt(root, "compile").out, /module "default".*contributed no recognised sources/, "a loose file")
  })

  test("with its sources at the root (no workspace module), the same, and so is its clone", () => {
    const root = folder({ workspace_module: false })
    const r = dt(root, "init")
    assert.equal(r.code, 0, r.out)
    assert.deepEqual(descriptors(root), [])
    assert.deepEqual(own(root), [])
    assert.equal(dt(root, "check").code, 0)
    const clone = path.join(SANDBOX, `clone-${++n}`)
    git(SANDBOX, ["clone", "-q", root, clone])
    link(clone)
    const c = dt(clone, "compile")
    assert.equal(c.code, 0, c.out)
    assert.doesNotMatch(c.out, /contributed no recognised sources/, c.out)
  })

  test("takes its first collection from a person, and a record in it", () => {
    const root = folder()
    assert.equal(dt(root, "init").code, 0)
    const a = dt(root, "add", "collections", "--name", "recipes", "--description", "A dish.")
    assert.equal(a.code, 0, a.out)
    assert.deepEqual(descriptors(root), ["modules/default/collections/recipes.collection.yaml"])
    assert.equal(dt(root, "check").code, 0)
  })

  test("installs a module that ships `notes`, and the module owns it", () => {
    const root = folder()
    assert.equal(dt(root, "init").code, 0)
    const r = dt(root, "install", "@probe/collide", "--from", REG)
    assert.equal(r.code, 0, r.out)
    assert.deepEqual(
      own(root).map(c => c.id),
      ["notes"]
    )
    assert.deepEqual(descriptors(root), [], "nothing was written into the workspace's own sources")
    assert.equal(dt(root, "check").code, 0)
  })
})

describe("a workspace that already has the starter of an earlier engine", () => {
  const STARTER = "modules/default/collections/notes.collection.yaml"
  const RECORD = "data/notes/2031-01-02--first.note.md"
  const withStarter = () => {
    const root = folder()
    assert.equal(dt(root, "init").code, 0)
    fs.writeFileSync(
      path.join(root, STARTER),
      "name: notes\nrecord_title: '{{ title }}'\ndescription: A dated note — the starter collection init seeds.\nids:\n  from: '{{ created | date }}--{{ title | slug }}'\n  pattern: ^\\d{4}-\\d{2}-\\d{2}--[a-z0-9-]+$\nfields:\n  title:\n    type: string\n    required: true\n  body:\n    type: markdown\n    body: true\n"
    )
    fs.mkdirSync(path.join(root, "data/notes"), { recursive: true })
    fs.writeFileSync(path.join(root, RECORD), "---\ntitle: First\n---\n\nkeep me\n")
    assert.equal(dt(root, "compile").code, 0)
    git(root, ["add", "modules", "data"])
    git(root, ["commit", "-qm", "the starter, used"])
    return root
  }
  const bytes = (root: string) =>
    Object.fromEntries(sources(root).map(f => [f, fs.readFileSync(path.join(root, f), "utf8")]))

  test("compile, check and a second init leave the collection, its record and the history as they were", () => {
    const root = withStarter()
    const before = bytes(root),
      head = git(root, ["rev-parse", "HEAD"])
    for (const verb of ["compile", "check", "init"]) {
      const r = dt(root, verb)
      assert.equal(r.code, 0, `${verb}: ${r.out}`)
    }
    assert.deepEqual(bytes(root), before)
    assert.equal(git(root, ["rev-parse", "HEAD"]), head)
    assert.match(dt(root, "get", "notes/2031-01-02--first").out, /keep me/)
  })

  test("a second init does not commit an edit of theirs to it", () => {
    const root = withStarter()
    fs.appendFileSync(path.join(root, STARTER), "display:\n  nav:\n    icon: book\n")
    const r = dt(root, "init")
    assert.equal(r.code, 0, r.out)
    assert.equal(git(root, ["status", "--porcelain"]), `M ${STARTER}`)
  })

  test("once its owner removed it, a second init does not bring it back", () => {
    const root = withStarter()
    git(root, ["rm", "-rq", STARTER, "data/notes"])
    git(root, ["commit", "-qm", "no notes"])
    assert.equal(dt(root, "init").code, 0)
    assert.deepEqual(descriptors(root), [])
  })

  test("a module that owns the name is still refused, and nothing of theirs changes", () => {
    const root = withStarter()
    const before = bytes(root)
    const r = dt(root, "install", "@probe/collide", "--from", REG)
    assert.equal(r.code, 1, r.out)
    assert.match(r.out, /name collision on collection "notes"/)
    const after = bytes(root)
    for (const f of ["package.json", STARTER, RECORD]) assert.equal(after[f], before[f], f)
  })

  test("removed with `dt rm`, as UPDATING.md says, it makes way for that module, in a clone as well", () => {
    const root = withStarter()
    git(root, ["rm", "-rq", "data/notes"])
    git(root, ["commit", "-qm", "no notes"])
    const rm = dt(root, "rm", "collections/notes")
    assert.equal(rm.code, 0, rm.out)
    const r = dt(root, "install", "@probe/collide", "--from", REG)
    assert.equal(r.code, 0, r.out)
    assert.equal(dt(root, "check").code, 0)
    const clone = path.join(SANDBOX, `clone-${++n}`)
    git(SANDBOX, ["clone", "-q", root, clone])
    assert.deepEqual(descriptors(clone), [], "the removal is committed, so a clone has one `notes`")
  })
})

// Tier 2 — the second cut at what every session reads first: a module's one line (capped at 120,
// no installed-package path), a skill's description (capped at 250), an installed package's empty
// collection named instead of listed, modules with no listed collection named on one line, and the
// compile warnings for a long DREAMTEAMER.md and a long orientation paragraph. Invented names only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  workspace,
  readFile,
  dt,
  writeModule,
  patchModulePkg,
  ownNotes,
  WS_MODULE,
  ENGINE_ROOT,
} from "../helpers/ws.ts"
import { MODULE_LINE_CAP, SKILL_DESCRIPTION_CAP, flatLength } from "../../src/record/collectionLine.ts"
import { renderContributions } from "../../src/compile/lib/renderContributions.ts"
import { emptyPackageCollections } from "../../src/compile/lib/emptyPackageCollections.ts"

const text = (n: number, lead = "Keeps a thing. "): string => lead + "x".repeat(n - lead.length - 1) + "."
const listingOf = (root: string): string =>
  /<!-- dreamteamer:listing:begin[\s\S]*?dreamteamer:listing:end -->/.exec(readFile(root, "CLAUDE.md") ?? "")?.[0] ?? ""

/** An installed package under node_modules/@probe/<id>, declared in the workspace's package.json. */
function installPackage(
  root: string,
  id: string,
  opts: { description?: string; collections?: Record<string, string>; skills?: Record<string, string> } = {}
): string {
  const dir = path.join(root, "node_modules", "@probe", id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: `@probe/${id}`,
      version: "1.0.0",
      dreamteamer: { description: opts.description ?? `The ${id} probe.` },
    })
  )
  for (const [name, yaml] of Object.entries(opts.collections ?? {})) {
    fs.mkdirSync(path.join(dir, "collections"), { recursive: true })
    fs.writeFileSync(path.join(dir, "collections", `${name}.collection.yaml`), yaml)
  }
  for (const [name, description] of Object.entries(opts.skills ?? {})) {
    fs.mkdirSync(path.join(dir, "skills", name), { recursive: true })
    fs.writeFileSync(
      path.join(dir, "skills", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: ${description}\n---\n\nBody.\n`
    )
  }
  const pkgFile = path.join(root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.dependencies = { ...pkg.dependencies, [`@probe/${id}`]: "1.0.0" }
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  return dir
}
const shelves = (storagePath = "data/probe-shelves"): string =>
  `name: probe-shelves\ndescription: A shelf in a probe store.\nuse_when: a shelf is named.\nstorage:\n  path: ${storagePath}\n  format: md\n  suffix: shelf\nids:\n  from: '{{ name | slug }}'\nfields:\n  name:\n    type: string\n    required: true\n`
const compile = (root: string): string => {
  const r = dt(root, "compile")
  assert.equal(r.code, 0, r.stderr)
  return r.stdout + r.stderr
}
const skillOf = (root: string, id: string, fm: string): void => {
  const d = path.join(root, "modules", WS_MODULE, "skills", id)
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, "SKILL.md"), `---\nname: ${id}\n${fm}---\n\nBody.\n`)
}

describe("a module's one line", () => {
  test("an installed package's head line has no node_modules path; a workspace module's keeps its path", () => {
    const ws = workspace({ compile: false, collections: ownNotes() })
    installPackage(ws.root, "racks", { collections: { "probe-shelves": shelves() } })
    fs.mkdirSync(path.join(ws.root, "data", "probe-shelves"), { recursive: true })
    fs.writeFileSync(path.join(ws.root, "data", "probe-shelves", "a.shelf.md"), "---\nname: a\n---\n")
    compile(ws.root)
    const l = listingOf(ws.root)
    assert.match(l, /^\*\*Racks\*\* \(`racks`\) — The racks probe\.$/m)
    assert.doesNotMatch(l, /node_modules/)
    assert.match(l, /^\*\*Default\*\* \(`default` · modules\/default\)/m)
  })

  test(`a workspace module's description: ${MODULE_LINE_CAP} passes, one over fails naming its package.json`, () => {
    assert.equal(MODULE_LINE_CAP, 120)
    const ws = workspace({ compile: false })
    writeModule(ws.root, "shop", { description: text(120), collections: {} })
    compile(ws.root)
    assert.equal(dt(ws.root, "check").code, 0)
    writeModule(ws.root, "shop", { description: text(121), collections: {} })
    compile(ws.root)
    const r = dt(ws.root, "check")
    assert.equal(r.code, 1, r.stdout)
    assert.match(r.stdout, /module "shop": its description is 121 characters, over 120/)
    assert.match(r.stdout, /dreamteamer\.description in modules\/shop\/package\.json/)
  })

  test("an installed package's description over the cap is a warning naming the package, never a failure", () => {
    const ws = workspace({ compile: false })
    installPackage(ws.root, "bins", { description: text(121) })
    compile(ws.root)
    const r = dt(ws.root, "check")
    assert.equal(r.code, 0, r.stdout)
    assert.match(
      r.stdout,
      /⚠ module "bins": its description is 121 characters, over 120 [^\n]*Shipped by @probe\/bins: update it\./
    )
  })
})

describe("modules with no listed collection", () => {
  test("named once on one line — a skills-only package, a package whose only collection is empty — never the engine", () => {
    const ws = workspace({ compile: false })
    installPackage(ws.root, "tips", { skills: { "probe-tip": "Use when a probe tip is wanted." } })
    installPackage(ws.root, "racks", { collections: { "probe-shelves": shelves() } })
    compile(ws.root)
    const l = listingOf(ws.root)
    assert.doesNotMatch(l, /^\*\*(Tips|Racks)\*\*/m)
    const line = l.split("\n").find(x => x.startsWith("Also installed, with no collection listed above:")) ?? ""
    assert.match(line, /`racks`/)
    assert.match(line, /`tips`/)
    assert.doesNotMatch(line, /`dreamteamer`/, "the engine's module is the system line")
  })

  test("a preset with only dependencies is named too", () => {
    const ws = workspace({ compile: false })
    const dir = installPackage(ws.root, "preset")
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"))
    pkg.dreamteamer.dependencies = []
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg))
    compile(ws.root)
    assert.match(listingOf(ws.root), /^Also installed, with no collection listed above: [^\n]*`preset`/m)
  })
})

describe("an installed package's empty collection", () => {
  test("is a name on the No records yet line, and its line returns with its first record", () => {
    const ws = workspace({ compile: false, collections: ownNotes() })
    installPackage(ws.root, "racks", { collections: { "probe-shelves": shelves() } })
    compile(ws.root)
    let l = listingOf(ws.root)
    assert.doesNotMatch(l, /^- probe-shelves — /m)
    assert.match(l, /^No records yet \(`dt get collections\/<name>` before the first write\): [^\n]*\bprobe-shelves\b/m)
    assert.match(l, /^- notes — /m, "the workspace's own empty collection keeps its line")
    fs.mkdirSync(path.join(ws.root, "data", "probe-shelves", "2026"), { recursive: true })
    fs.writeFileSync(path.join(ws.root, "data", "probe-shelves", "2026", "a.shelf.md"), "---\nname: a\n---\n")
    compile(ws.root)
    l = listingOf(ws.root)
    assert.match(l, /^- probe-shelves — A shelf in a probe store\. Use when a shelf is named\.$/m)
    assert.doesNotMatch(l, /^No records yet/m)
  })

  test("keeps its line when the workspace overlays it, or when its root is env-pointed", () => {
    const ws = workspace({ compile: false })
    installPackage(ws.root, "racks", {
      collections: {
        "probe-shelves": shelves(),
        "probe-bins": shelves("${env:PROBE_UNSET_ROOT}/bins").replace("probe-shelves", "probe-bins"),
      },
    })
    const ov = path.join(ws.root, "modules", WS_MODULE, "collections", "probe-shelves.collection.yaml")
    fs.writeFileSync(ov, "name: probe-shelves\noverlay: true\nfields:\n  colour:\n    type: string\n")
    patchModulePkg(ws.root, WS_MODULE, { peer_collections: ["probe-shelves"] })
    compile(ws.root)
    const l = listingOf(ws.root)
    assert.match(l, /^- probe-shelves — /m, "overlaid by the workspace: its own")
    assert.match(l, /^- probe-bins — /m, "an env-pointed root is not read")
  })
  test("keeps its line when its records are placed under a parent, live in another repository or in runtime storage", () => {
    const ws = workspace({ compile: false })
    const yaml = (name: string, compiled: string, storage = `  path: data/${name}\n  suffix: thing\n`): string =>
      `name: ${name}\nstorage:\n${storage}compiled:\n  module: racks\n${compiled}`
    const entry = (y: string) => ({ sources: [], bytes: Buffer.from(y) })
    const entries = new Map([
      ["collections/probe-plain.collection.yaml", entry(yaml("probe-plain", "  repo: .\n"))],
      [
        "collections/probe-placed.collection.yaml",
        entry(
          yaml(
            "probe-placed",
            "  repo: .\n",
            "  path: data/probe-placed\n  suffix: thing\n  under:\n    parent: shelf\n    subfolder: placed\n"
          )
        ),
      ],
      ["collections/probe-elsewhere.collection.yaml", entry(yaml("probe-elsewhere", "  repo: vendor/other\n"))],
      ["collections/probe-runtime.collection.yaml", entry(yaml("probe-runtime", "  repo: .\n  runtime: true\n"))],
    ])
    const modules = [{ id: "racks", location: "node_modules" }] as unknown as Parameters<
      typeof emptyPackageCollections
    >[2]
    const named = emptyPackageCollections(ws.root, entries, modules)
    assert.deepEqual(
      [...named],
      ["probe-plain"],
      "only the plain empty folder is named; the three unreadable ones keep their line"
    )
  })
})

describe("a skill's description", () => {
  test(`a workspace skill at ${SKILL_DESCRIPTION_CAP} passes; one over fails naming its source and the count`, () => {
    assert.equal(SKILL_DESCRIPTION_CAP, 250)
    const ws = workspace({ compile: false })
    skillOf(ws.root, "probe-help", `description: ${text(250, "Use when ")}\n`)
    compile(ws.root)
    assert.equal(dt(ws.root, "check").code, 0)
    skillOf(ws.root, "probe-help", `description: ${text(251, "Use when ")}\n`)
    compile(ws.root)
    const r = dt(ws.root, "check")
    assert.equal(r.code, 1, r.stdout)
    assert.match(r.stdout, /modules\/default\/skills\/probe-help\/SKILL\.md/)
    assert.match(r.stdout, /skill "probe-help": its description is 251 characters, over 250/)
  })

  test("an installed package's skill over the cap is a warning naming the package", () => {
    const ws = workspace({ compile: false })
    installPackage(ws.root, "tips", { skills: { "probe-tip": text(251, "Use when ") } })
    compile(ws.root)
    const r = dt(ws.root, "check")
    assert.equal(r.code, 0, r.stdout)
    assert.match(
      r.stdout,
      /⚠ skill "probe-tip": its description is 251 characters, over 250[^\n]*Shipped by @probe\/tips: update it\./
    )
  })

  test("every skill the engine ships fits the cap", () => {
    const dir = path.join(ENGINE_ROOT, "skills")
    for (const id of fs.readdirSync(dir)) {
      const t = fs.readFileSync(path.join(dir, id, "SKILL.md"), "utf8")
      const d = /^description: (.*)$/m.exec(t)?.[1]?.replace(/^"|"$/g, "") ?? ""
      assert.ok(d && flatLength(d) <= 250, `${id}: ${flatLength(d)}`)
    }
  })
})

describe("the system collections and mixins", () => {
  test("names only: no system collection or mixin has a line of its own", () => {
    const ws = workspace()
    const l = listingOf(ws.root)
    assert.doesNotMatch(l, /^- (collections|agents|skills|repos|docs|entity) — /m)
    assert.match(l, /^\*\*System collections\*\*[^\n]*build output: collections · agents/m)
    assert.match(l, /^MIXINS — [^\n]*: docs · entity\.$/m)
  })

  test("using-dreamteamer holds each system collection's sentence, and the always-on test is written down", () => {
    const refs = fs.readFileSync(path.join(ENGINE_ROOT, "skills/using-dreamteamer/references/collections.md"), "utf8")
    for (const k of [
      "collections",
      "agents",
      "command-bindings",
      "commands",
      "mixins",
      "modules",
      "repos",
      "skills",
      "ui-views",
    ])
      assert.match(refs, new RegExp(`^- \\*\\*${k}\\*\\* — \\S`, "m"), k)
    for (const f of ["skills/using-dreamteamer/SKILL.md", "README.md", "src/README.md"])
      assert.match(
        fs.readFileSync(path.join(ENGINE_ROOT, f), "utf8").replace(/\s+/g, " "),
        /only if breaking it does damage before a skill could load, or it is the trigger that loads a skill or dispatches an agent/,
        f
      )
  })
})

describe("the generic rules using-dreamteamer carries for every workspace", () => {
  test("commit records by id, search before inventing, the workspace's doctor first", () => {
    const s = fs.readFileSync(path.join(ENGINE_ROOT, "skills/using-dreamteamer/SKILL.md"), "utf8").replace(/\s+/g, " ")
    assert.match(s, /records by id, `dt commit <collection>\/<id> …`, never by collection/)
    assert.match(s, /search the collections before inventing anything/)
    assert.match(
      s,
      /run the workspace's doctor first\*\* — `npm run doctor` where `package.json` defines one, else `dt doctor`/
    )
  })
})

describe("the warnings for what comes before the listing", () => {
  test("DREAMTEAMER.md over 8,192 bytes is warned about; at 8,192 it is not; compile exits 0", () => {
    const ws = workspace({ compile: false })
    fs.writeFileSync(path.join(ws.root, "DREAMTEAMER.md"), "r".repeat(8191) + "\n")
    assert.doesNotMatch(compile(ws.root), /DREAMTEAMER\.md is [\d,]+ bytes, over 8,192/)
    fs.writeFileSync(path.join(ws.root, "DREAMTEAMER.md"), "r".repeat(8192) + "\n")
    assert.match(compile(ws.root), /⚠ DREAMTEAMER\.md is 8,193 bytes, over 8,192 — every session reads it whole, first/)
  })

  test("an orientation paragraph over 300 characters is warned about by extension name; at 300 it is not", () => {
    const warned: string[] = []
    const warn = console.warn
    console.warn = (m: string) => warned.push(m)
    try {
      renderContributions({
        entries: new Map(),
        harnesses: [],
        extensions: [{ name: "@probe/ok", orientation: "o".repeat(300) } as never],
      })
      renderContributions({
        entries: new Map(),
        harnesses: [],
        extensions: [{ name: "@probe/long", orientation: "o".repeat(301) } as never],
      })
    } finally {
      console.warn = warn
    }
    assert.equal(warned.length, 1, warned.join("\n"))
    assert.match(warned[0], /extension @probe\/long: its orientation paragraph is 301 characters, over 300/)
  })
})

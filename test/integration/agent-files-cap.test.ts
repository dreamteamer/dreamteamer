// Tier 2 — the two things that keep an agent file small enough to be read whole: the 160-character
// cap on a collection's one line (`dt check` fails over it, compile warns and cuts nothing), and
// compile's warning for a file past 32,768 bytes. Invented names only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  workspace,
  simpleCollection,
  compileQuietly,
  readFile,
  dt,
  installFixture,
  patchModulePkg,
} from "../helpers/ws.ts"
import { COLLECTION_LINE_CAP } from "../../src/record/collectionLine.ts"

/** A description and a use_when whose flattened lengths add up to exactly `total`. */
const pair = (total: number): { description: string; use_when: string } => {
  const description = "A thing kept on a shelf."
  const lead = "a thing turns up "
  return { description, use_when: lead + "x".repeat(total - description.length - lead.length - 1) + "." }
}
const thing = (extra: Record<string, unknown>) => simpleCollection({ storage: { suffix: "thing" }, ...extra })

describe("the cap on a collection's one line", () => {
  test("the cap is 160", () => assert.equal(COLLECTION_LINE_CAP, 160))

  test("at exactly the cap: compile is quiet about it and dt check passes", () => {
    const ws = workspace({ collections: { things: thing(pair(160)) } })
    assert.ok(!ws.out.warnings.some(w => w.includes("characters together")), ws.out.warnings.join("\n"))
    const res = dt(ws.root, "check")
    assert.equal(res.code, 0, res.stdout)
  })

  test("one over: dt check exits 1 naming the collection and the count; compile warns, exits 0 and prints the line whole", () => {
    const over = pair(161)
    const ws = workspace({ collections: { things: thing(over) } })
    assert.equal(ws.out.code, 0)
    const warned = ws.out.warnings.filter(w => w.includes("characters together"))
    assert.equal(warned.length, 1, ws.out.warnings.join("\n"))
    assert.match(warned[0], /collection things: description and use_when are 161 characters together, over 160/)
    for (const f of ["CLAUDE.md", "AGENTS.md"])
      assert.ok(
        readFile(ws.root, f).includes(`- things — ${over.description} Use when ${over.use_when}\n`),
        `${f} holds the line whole — compile never cuts one`
      )
    const res = dt(ws.root, "check")
    assert.equal(res.code, 1)
    assert.match(res.stdout, /collection "things": description and use_when are 161 characters together, over 160/)
    assert.match(res.stdout, /Shorten them in its source/)
    assert.match(res.stdout, /1 violation\b/)
  })

  test("whitespace is collapsed before counting: a folded value counts as its one line", () => {
    const p = pair(160)
    const ws = workspace({
      collections: { things: thing({ description: p.description, use_when: p.use_when.replace(/ /g, "\n   ") }) },
    })
    assert.equal(dt(ws.root, "check").code, 0)
  })

  test("a collection an installed package ships is named with its package: update it, not shorten it", () => {
    const ws = workspace({ compile: false })
    const dir = installFixture(ws.root, "probe-collide")
    // the fixture package ships a `notes` that collides with the starter one: ship this instead
    fs.rmSync(path.join(dir, "collections", "notes.collection.yaml"))
    const p = pair(200)
    fs.writeFileSync(
      path.join(dir, "collections", "probe-notes.collection.yaml"),
      `name: probe-notes\ndescription: ${p.description}\nuse_when: ${p.use_when}\nstorage:\n  path: data/probe-notes\n  format: md\nids:\n  from: '{{ name | slug }}'\nfields:\n  name:\n    type: string\n    required: true\n  notes:\n    type: markdown\n    body: true\n`
    )
    // through the CLI: installFixture declared the dependency in package.json on disk
    const compiled = dt(ws.root, "compile")
    assert.equal(compiled.code, 0, compiled.stderr)
    assert.match(
      compiled.stderr + compiled.stdout,
      /collection probe-notes: description and use_when are 200 characters/
    )
    const res = dt(ws.root, "check")
    assert.equal(res.code, 1, res.stdout)
    assert.match(res.stdout, /collection "probe-notes": description and use_when are 200 characters together/)
    assert.match(res.stdout, /It is shipped by @probe\/collide: update that module/)
  })
})

describe("the remedy names the source that can shorten the line", () => {
  const overlaid = (useWhen: string) => {
    const ws = workspace({ compile: false })
    const dir = installFixture(ws.root, "probe-collide")
    fs.rmSync(path.join(dir, "collections", "notes.collection.yaml"))
    fs.writeFileSync(
      path.join(dir, "collections", "probe-notes.collection.yaml"),
      "name: probe-notes\ndescription: A short note.\nuse_when: a note is taken.\nstorage:\n  path: data/probe-notes\n  format: md\nids:\n  from: '{{ name | slug }}'\nfields:\n  name:\n    type: string\n    required: true\n  notes:\n    type: markdown\n    body: true\n"
    )
    // the workspace's own module overlays the package's collection with a longer trigger
    const own = path.join(ws.root, "modules", "default", "collections", "probe-notes.collection.yaml")
    fs.mkdirSync(path.dirname(own), { recursive: true })
    fs.writeFileSync(own, `name: probe-notes\noverlay: true\nuse_when: ${useWhen}\nfields: {}\n`)
    patchModulePkg(ws.root, "default", { dependencies: ["@probe/collide"] })
    const compiled = dt(ws.root, "compile")
    assert.equal(compiled.code, 0, compiled.stderr + compiled.stdout)
    return dt(ws.root, "check")
  }

  test("a workspace overlay that lengthens a package's collection is named beside the package, not instead of it", () => {
    const res = overlaid(pair(200).use_when)
    assert.equal(res.code, 1, res.stdout)
    assert.match(res.stdout, /collection "probe-notes": description and use_when are \d+ characters together, over 160/)
    assert.match(
      res.stdout,
      /Its line is merged from @probe\/collide \(an installed package: update it\) and the overlay in module default: shorten the description or use_when in the source that sets it\./
    )
    assert.doesNotMatch(res.stdout, /It is shipped by @probe\/collide: update that module/)
  })

  test("an overlay that keeps the line under the cap changes nothing", () => {
    assert.equal(overlaid("a longer note is taken.").code, 0)
  })
})

describe("compile warns about an agent file past 32,768 bytes", () => {
  const warnings = (ws: ReturnType<typeof workspace>): string[] =>
    ws.out.warnings.filter(w => /bytes, over 32,768/.test(w))

  test("a small workspace draws no such warning", () => {
    assert.deepEqual(warnings(workspace()), [])
  })

  test("each file over it is named with its size; AGENTS.md's names Codex; compile still exits 0", () => {
    const ws = workspace({ compile: false })
    fs.writeFileSync(path.join(ws.root, "DREAMTEAMER.md"), "A rule that takes room.\n".repeat(1500))
    const out = compileQuietly(ws.ws)
    assert.equal(out.code, 0)
    const got = out.warnings.filter(w => /bytes, over 32,768/.test(w))
    for (const f of ["CLAUDE.md", "AGENTS.md", "GEMINI.md", ".cursor/rules/dreamteamer.mdc"]) {
      const size = fs.statSync(path.join(ws.root, f)).size
      assert.ok(size > 32768)
      const line = got.find(w => w.startsWith(`⚠ ${f} is ${size.toLocaleString("en-US")} bytes`))
      assert.ok(line, `${f} is warned about with its size:\n${got.join("\n")}`)
      assert.equal(/Codex reads only the first 32,768 bytes/.test(line), f === "AGENTS.md", f)
      assert.match(line, /Shorten DREAMTEAMER\.md, or move a procedure into a skill\.$/)
    }
    assert.equal(got.length, 4)
  })

  test("exactly 32,768 bytes is not over", () => {
    const ws = workspace({ compile: false })
    const file = path.join(ws.root, "DREAMTEAMER.md")
    fs.writeFileSync(file, "x\n")
    compileQuietly(ws.ws)
    const base = fs.statSync(path.join(ws.root, "CLAUDE.md")).size
    fs.writeFileSync(file, "x".repeat(32768 - base + 1) + "\n")
    const at = compileQuietly(ws.ws)
    assert.equal(fs.statSync(path.join(ws.root, "CLAUDE.md")).size, 32768)
    assert.ok(!at.warnings.some(w => w.startsWith("⚠ CLAUDE.md is")), at.warnings.join("\n"))
    fs.writeFileSync(file, "x".repeat(32768 - base + 2) + "\n")
    const over = compileQuietly(ws.ws)
    assert.ok(over.warnings.some(w => w.startsWith("⚠ CLAUDE.md is 32,769 bytes, over 32,768.")))
  })
})

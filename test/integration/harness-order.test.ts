// Tier 2 — the root harness files: the orientation paragraph first, the operator's DREAMTEAMER.md
// after it, the listing last — system collections (the schema of schemas first) before any module —
// and the files gitignored. "As an agent whose harness reads only the head of AGENTS.md, I still
// read every rule; what I lose is the tail of the listing." Invented names only.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace, writeCollection, compileError, compileQuietly, git, readFile } from "../helpers/ws.ts"
import {
  BEGIN,
  END,
  INSTRUCTIONS_BEGIN,
  INSTRUCTIONS_END,
  LISTING_BEGIN,
  LISTING_END,
} from "../../src/compile/consts.ts"
import { MANAGED_BLOCKS } from "../../src/api.ts"

const ROOT_FILES = ["CLAUDE.md", "AGENTS.md", "GEMINI.md"]
const count = (text: string, needle: string): number => text.split(needle).length - 1

const NOTE = {
  description: "A note.",
  ids: { from: "{{ title | slug }}" },
  fields: { title: { type: "string", required: true }, body: { type: "markdown", body: true } },
}

test("a workspace still carrying dreamteamer.md is refused with the rename", () => {
  const w = workspace({ compile: false })
  fs.writeFileSync(path.join(w.root, "dreamteamer.md"), "Rule one.\n")
  assert.match(
    compileError(w.ws),
    /the instructions source is DREAMTEAMER\.md, and dreamteamer\.md is not read — rename it/
  )
})

test("every agent file reads orientation, then the operator's rules, then the listing", () => {
  const w = workspace({ compile: false })
  writeCollection(w.root, "notes", NOTE)
  fs.writeFileSync(path.join(w.root, "DREAMTEAMER.md"), "OPERATOR RULE: always measure.\n")
  assert.equal(compileError(w.ws), null)
  for (const f of ROOT_FILES) {
    const text = readFile(w.root, f)
    assert.equal(
      text.split("\n").find(l => l.trim()),
      BEGIN,
      `${f} opens with the orientation block`
    )
    const end = text.indexOf(END)
    const rule = text.indexOf("OPERATOR RULE")
    const listing = text.indexOf(LISTING_BEGIN)
    const firstCollection = text.search(/^- notes — /m)
    assert.ok(end > 0 && rule > end, `${f}: the rule follows the orientation block`)
    assert.ok(text.indexOf(INSTRUCTIONS_BEGIN) > end && text.indexOf(INSTRUCTIONS_END) < listing, f)
    assert.ok(listing > rule, `${f}: the listing follows the rule`)
    assert.ok(firstCollection > listing, `${f}: the first collection line is inside the listing`)
    assert.doesNotMatch(text.slice(0, end), /^- [a-z]/m, `${f}: the orientation block lists no collection`)
    assert.match(text.slice(0, end), /read the `using-dreamteamer` skill/, `${f}: orientation says what this is`)
  }
  // the cursor rule is written whole: the same order under its frontmatter
  const mdc = readFile(w.root, ".cursor/rules/dreamteamer.mdc")
  const [what, rule, first] = [
    mdc.indexOf("read the `using-dreamteamer` skill"),
    mdc.indexOf("OPERATOR RULE"),
    mdc.search(/^- collections — /m),
  ]
  assert.ok(what > 0 && what < rule && rule < first, "the cursor rule: orientation, rule, listing")
})

test("a harness that reads only the first 32,768 bytes reads every rule and loses only listing", () => {
  const w = workspace({ compile: false })
  // a listing long enough to push the file well past the cut: 150 collections at the cap
  for (let i = 0; i < 150; i++)
    writeCollection(w.root, `things-${i}`, {
      ...NOTE,
      description: `Thing number ${i}, ${"padded ".repeat(8)}to a long line.`,
      use_when: `a thing of kind ${i} turns up and ${"really ".repeat(6)}needs a home.`,
    })
  const rules = `RULES-START\n${"A rule that must be read.\n".repeat(600)}RULES-END\n`
  fs.writeFileSync(path.join(w.root, "DREAMTEAMER.md"), rules)
  assert.equal(compileError(w.ws), null)
  const bytes = fs.readFileSync(path.join(w.root, "AGENTS.md"))
  assert.ok(bytes.length > 32768, `the fixture must pass the cut (${bytes.length})`)
  const head = bytes.subarray(0, 32768).toString("utf8")
  assert.ok(head.includes("RULES-START") && head.includes("RULES-END"), "the whole rule text is in the head")
  assert.ok(head.includes(LISTING_BEGIN) && !head.includes(LISTING_END), "what the cut loses is listing")
})

test("a file an older engine wrote is reordered by one compile, and the next changes no byte", () => {
  const w = workspace({ compile: false })
  writeCollection(w.root, "notes", NOTE)
  fs.writeFileSync(path.join(w.root, "DREAMTEAMER.md"), "OPERATOR RULE: always measure.\n")
  // the shape before the listing had a block of its own: listing inside the first block, rules below
  const old = `${BEGIN}\nold orientation\n- collections — old line\n    use when: old\n${END}\n\n${INSTRUCTIONS_BEGIN}\nOLD RULE\n${INSTRUCTIONS_END}\n\nMY OWN NOTE, kept.\n`
  for (const f of ROOT_FILES) fs.writeFileSync(path.join(w.root, f), old)
  assert.equal(compileError(w.ws), null)
  const first = ROOT_FILES.map(f => readFile(w.root, f))
  for (const [i, text] of first.entries()) {
    for (const m of [BEGIN, END, INSTRUCTIONS_BEGIN, INSTRUCTIONS_END, LISTING_BEGIN, LISTING_END])
      assert.equal(count(text, m), 1, `${ROOT_FILES[i]} holds ${m} once`)
    assert.doesNotMatch(text, /old orientation|old line|OLD RULE|^ {4}use when:/m)
    assert.ok(text.indexOf(END) < text.indexOf("OPERATOR RULE"))
    assert.ok(text.indexOf("OPERATOR RULE") < text.indexOf(LISTING_BEGIN))
    assert.ok(text.trimEnd().endsWith("MY OWN NOTE, kept."), "the operator's own text follows the blocks")
  }
  compileQuietly(w.ws)
  assert.deepEqual(
    ROOT_FILES.map(f => readFile(w.root, f)),
    first,
    "a second compile changes nothing"
  )
})

test("with no DREAMTEAMER.md the listing follows the orientation; a harness switched off leaves no block", () => {
  const w = workspace({ compile: false })
  writeCollection(w.root, "notes", NOTE)
  fs.writeFileSync(path.join(w.root, "DREAMTEAMER.md"), "OPERATOR RULE: always measure.\n")
  compileQuietly(w.ws)
  fs.rmSync(path.join(w.root, "DREAMTEAMER.md"))
  compileQuietly(w.ws)
  const text = readFile(w.root, "AGENTS.md")
  assert.doesNotMatch(text, /dreamteamer:instructions|OPERATOR RULE/)
  assert.ok(text.indexOf(END) < text.indexOf(LISTING_BEGIN) && text.indexOf(LISTING_BEGIN) > 0)
  // GEMINI.md also holds a line of the operator's own; AGENTS.md holds only managed blocks
  fs.appendFileSync(path.join(w.root, "GEMINI.md"), "\nMY OWN NOTE, kept.\n")
  const pkgFile = path.join(w.root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.dreamteamer.harnesses = ["claude-code"]
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  compileQuietly({ root: w.root, pkg })
  assert.equal(fs.existsSync(path.join(w.root, "AGENTS.md")), false, "a file of blocks alone is removed")
  assert.equal(readFile(w.root, "GEMINI.md").trim(), "MY OWN NOTE, kept.", "the operator's text is all that stays")
})

test("the public list of managed blocks names all three, in file order", () => {
  assert.deepEqual(
    MANAGED_BLOCKS.map(b => [b.id, b.begin, b.end]),
    [
      ["orientation", BEGIN, END],
      ["instructions", INSTRUCTIONS_BEGIN, INSTRUCTIONS_END],
      ["listing", LISTING_BEGIN, LISTING_END],
    ]
  )
})

test("inside the listing, the system collections are one line of names, collections first, then the modules", () => {
  const w = workspace({ compile: false })
  writeCollection(w.root, "notes", NOTE)
  compileQuietly(w.ws)
  const text = fs.readFileSync(path.join(w.root, "CLAUDE.md"), "utf8")
  const block = text.slice(text.indexOf(LISTING_BEGIN), text.indexOf(LISTING_END))
  const lines = block.split("\n")
  const sysHead = lines.findIndex(l => l.startsWith("**System collections**"))
  const firstModule = lines.findIndex((l, i) => i > sysHead && /^\*\*/.test(l))
  assert.ok(sysHead >= 0 && firstModule > sysHead, block)
  const sys = lines[sysHead]
  assert.ok(sys.indexOf("collections ·") < sys.indexOf("agents"), "collections is named first")
  for (const k of ["collections", "skills", "agents", "commands", "mixins", "modules", "repos"])
    assert.match(sys, new RegExp(`\\b${k}\\b`), `${k} is named on the system line`)
  assert.ok(
    !lines.some(l => /^- (collections|skills|agents|commands|mixins|modules|repos) — /.test(l)),
    "no system collection has a line of its own"
  )
  assert.ok(
    lines.slice(firstModule).some(l => /^- notes — /.test(l)),
    "the workspace module follows"
  )
})

test("the root harness files are gitignored: init writes the lines, and compile leaves none for git", () => {
  const w = workspace({ compile: false })
  const ignore = fs.readFileSync(path.join(w.root, ".gitignore"), "utf8").split("\n")
  for (const f of ["/CLAUDE.md", "/AGENTS.md", "/GEMINI.md", "/NOTEBOOKLM.md"]) assert.ok(ignore.includes(f), f)
  compileQuietly(w.ws)
  const status = git(w.root, ["status", "--porcelain"])
  assert.doesNotMatch(status, /CLAUDE\.md|AGENTS\.md|GEMINI\.md/)
})

test("compile adds the lines to an existing workspace that lacks them", () => {
  const w = workspace({ compile: false })
  const gi = path.join(w.root, ".gitignore")
  fs.writeFileSync(
    gi,
    fs
      .readFileSync(gi, "utf8")
      .split("\n")
      .filter(l => !/^\/(CLAUDE|AGENTS|GEMINI|NOTEBOOKLM)\.md$/.test(l))
      .join("\n")
  )
  const out = compileQuietly(w.ws)
  assert.ok(out.stdout.some(l => /\.gitignore now ignores \/CLAUDE\.md/.test(l)))
  assert.ok(fs.readFileSync(gi, "utf8").split("\n").includes("/CLAUDE.md"))
})

// rnd/tests/dreamteamer/cr-dt-011-h10-case-fold-ids — held-out, written by the plan review.
// A key id and a slug id that fold to one name (HOFOLD and hofold) live in two sources that can coexist
// on a case-insensitive disk (two packages, or a package and the workspace's own module). Compile
// refuses them, naming both ids and both owners; nothing lands at the folded runtime path, and a
// workspace that compiled the first keeps that record exactly.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace, git } from "../helpers/ws.ts"
import { run, install, writeItem, listed } from "./held-out-cr-dt-011-lib.ts"

const plain = { type: "module", files: ["env-items"], dreamteamer: {} }
const KEY = { name: "Fold key", kind: "env-var" }
const SLUG = { name: "Fold tool", kind: "tool", tool: { name: "hofold-synthetic-absent" } }

/** The runtime files whose names fold to hofold. */
const folded = (root: string): string[] => {
  const dir = path.join(root, ".dreamteamer", "env-items")
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.toLowerCase().startsWith("hofold.")) : []
}

test("cr-dt-011 h10-case-fold-ids: a slug from a second package that folds onto an installed key id is refused, and the key's record stays", () => {
  const f = workspace({ compile: false })
  writeItem(install(f.root, "@synthetic/upper", plain), "HOFOLD", KEY)
  const c1 = run(f.root, ["compile"])
  assert.equal(c1.code, 0, c1.stdout + c1.stderr)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: upper"])

  writeItem(install(f.root, "@synthetic/lower", plain), "hofold", SLUG)
  const c2 = run(f.root, ["compile"])
  const said = c2.stdout + c2.stderr
  assert.notEqual(c2.code, 0, `HOFOLD and hofold both compiled:\n${said}`)
  assert.match(said, /HOFOLD/, said)
  assert.match(said, /\bhofold\b/, said)
  assert.match(said, /@synthetic\/upper|\bupper\b/, `the refusal names the first owner:\n${said}`)
  assert.match(said, /@synthetic\/lower|\blower\b/, `the refusal names the second owner:\n${said}`)

  assert.deepEqual(folded(f.root), ["HOFOLD.item.yaml"], "one runtime file at the folded name, the key's")
  const l = listed(f.root)
  assert.deepEqual(Object.keys(l), ["HOFOLD"], Object.keys(l).join(", "))
  assert.equal(l.HOFOLD.name, "Fold key", "the key's record was not overwritten by the slug's")
})

test("cr-dt-011 h10-case-fold-ids: a key id in the workspace's own module and a folding slug in a package are refused in one compile", () => {
  const f = workspace({ compile: false })
  writeItem(path.join(f.root, "modules", "default"), "HOFOLD", KEY)
  writeItem(install(f.root, "@synthetic/lower", plain), "hofold", SLUG)
  const c = run(f.root, ["compile"])
  const said = c.stdout + c.stderr
  assert.notEqual(c.code, 0, `HOFOLD and hofold both compiled:\n${said}`)
  assert.match(said, /HOFOLD/, said)
  assert.match(said, /\bhofold\b/, said)
  assert.ok(folded(f.root).length <= 1, `two runtime files fold to one name: ${folded(f.root).join(", ")}`)
})

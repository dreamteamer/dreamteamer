// rnd/tests/dreamteamer/cr-dt-011-h1-unit-membership — held-out, written by the test stage.
// A package with two units whose items omit `unit` is refused at compile naming each item and the
// package; a unit that disappears between two versions of a package leaves its item reading no
// evidence, never ready, in dt list, dt get, dt doctor and dt status, and the reads write nothing.
import { test } from "node:test"
import assert from "node:assert/strict"
import { workspace, git, treeHash } from "../helpers/ws.ts"
import { run, install, writeItem, extensionEntry, listed, doctorBlock, statusLine } from "./held-out-cr-dt-011-lib.ts"

const unit = (id: string, check: string, status = "ready") =>
  `{ id: ${JSON.stringify(id)}, version: 1, inputs: [], inspect: () => ({ checks: [{ id: ${JSON.stringify(check)}, status: ${JSON.stringify(status)}, title: ${JSON.stringify(check)}, detail: "synthetic", evidence: { at: "2026-01-01T00:00:00.000Z" } }] }), plan: () => ({ actions: [] }), apply: () => ({ ok: true, changed: [] }) }`

test("cr-dt-011 h1-unit-membership: a package with two units whose items omit unit is refused, naming each item and the package", () => {
  const f = workspace({ compile: false })
  const dir = install(
    f.root,
    "@synthetic/twin",
    { type: "module", files: ["entry.js", "env-setup-items"], dreamteamer: { extension: "./entry.js" } },
    { "entry.js": extensionEntry(`[${unit("twin-one", "twin-one.x")}, ${unit("twin-two", "twin-two.x")}]`) }
  )
  writeItem(dir, "alpha", { name: "Alpha", kind: "cache", check: "twin-one.x" })
  writeItem(dir, "beta", { name: "Beta", kind: "tool", tool: { name: "twin-beta-synthetic-absent" } })
  const c = run(f.root, ["compile"])
  assert.notEqual(c.code, 0, `compile accepted items with no unit in a two-unit package:\n${c.stdout}${c.stderr}`)
  const said = c.stdout + c.stderr
  assert.match(said, /twin\/alpha/, said)
  assert.match(said, /twin\/beta/, said)
  assert.match(said, /@synthetic\/twin/, said)
})

test("cr-dt-011 h1-unit-membership: a unit dropped by the next version leaves its item reading no evidence, never ready, in every verb", () => {
  const f = workspace({ compile: false })
  const manifest = (version: string, withUnit: boolean) => ({
    version,
    type: "module",
    files: withUnit ? ["entry.js", "env-setup-items"] : ["env-setup-items"],
    dreamteamer: withUnit ? { extension: "./entry.js" } : {},
  })
  const v1 = install(f.root, "@synthetic/fades", manifest("1.0.0", true), {
    "entry.js": extensionEntry(`[${unit("fade", "fade.x")}]`),
  })
  writeItem(v1, "fade-cache", { name: "Fade cache", kind: "cache", unit: "fade", check: "fade.x" })
  const c1 = run(f.root, ["compile"])
  assert.equal(c1.code, 0, c1.stdout + c1.stderr)
  const id = "fades/fade-cache"
  assert.equal(listed(f.root)[id]?.state, "ready", "under v1 its unit's check proves it")

  // v2 of the same package: the unit is gone, the item still names it
  const v2 = install(f.root, "@synthetic/fades", manifest("2.0.0", false))
  writeItem(v2, "fade-cache", { name: "Fade cache", kind: "cache", unit: "fade", check: "fade.x" })
  const c2 = run(f.root, ["compile"])
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: fades 2.0.0"])
  if (c2.code !== 0) {
    // the update may be refused instead, with its reason
    assert.match(c2.stdout + c2.stderr, /fade/, c2.stdout + c2.stderr)
    return
  }
  const before = treeHash(f.root)

  const item = listed(f.root)[id]
  assert.ok(item, `${id} is listed under v2`)
  assert.equal(item.state, "no-evidence", `dt list reads ${item.state} (${item.detail})`)

  const g = run(f.root, ["get", `env-setup-items/${id}`, "--json"])
  assert.equal(g.code, 0, g.stderr)
  const got = JSON.parse(g.stdout)
  const state = got.state ?? got.fields?.state
  assert.equal(state, "no-evidence", `dt get reads ${state}`)

  const d = run(f.root, ["doctor"])
  const rows = doctorBlock(d.stdout, "fade")
  assert.notEqual(rows, "", `doctor shows the unit fade:\n${d.stdout}`)
  assert.doesNotMatch(rows.split("\n")[0], /READY/, rows)
  const row = rows.split("\n").find(l => l.includes("Fade cache")) ?? ""
  assert.notEqual(row, "", rows)
  assert.doesNotMatch(row, /✔/, `the doctor row reads ready: ${row}`)
  assert.match(row, /no evidence/, row)

  const s = run(f.root, ["status"])
  assert.equal(s.code, 0, s.stderr)
  const line = statusLine(s.stdout, "fade")
  assert.notEqual(line, "", s.stdout)
  assert.doesNotMatch(line, /^ {2}fade\s+ready\b/, line)

  assert.equal(treeHash(f.root), before, "the reads changed no file")
})

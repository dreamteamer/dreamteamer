// rnd/tests/dreamteamer/cr-dt-011-h4-scoped-ids-and-short-name-collision — held-out, written by the test stage.
// A scoped package's item gets one well-formed id that dt list, dt get, dt next and the engine's
// /setup:run binding gate all resolve; a second package with the same short name and an item of the
// same name is refused naming both packages, or gets a distinct id — never one shadowing the other.
import { test } from "node:test"
import assert from "node:assert/strict"
import { workspace, git } from "../helpers/ws.ts"
import { run, install, writeItem, listed } from "./held-out-cr-dt-011-lib.ts"

const pkg = { files: ["env-setup-items"], dreamteamer: {} }

test("cr-dt-011 h4-scoped-ids-and-short-name-collision: a scoped package's item id resolves the same in list, get, next and the binding gate", () => {
  const f = workspace({ compile: false })
  const a = install(f.root, "@scope-a/widget", pkg)
  writeItem(a, "widget-key", { name: "Widget key", kind: "env-var", env: "WIDGET_KEY" })
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stdout + c.stderr)

  const ids = Object.keys(listed(f.root))
  assert.equal(ids.length, 1, ids.join(", "))
  const id = ids[0]
  // the collection's id shape: <module>/<name>, each a lowercase slug, no scope '@' left to split on
  assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*\/[a-z0-9]+(-[a-z0-9]+)*$/, id)
  assert.equal(listed(f.root)[id].module, "@scope-a/widget")

  const g = run(f.root, ["get", `env-setup-items/${id}`, "--json"])
  assert.equal(g.code, 0, g.stderr)
  const got = JSON.parse(g.stdout)
  assert.equal(got.name ?? got.fields?.name, "Widget key")
  assert.equal(got.state ?? got.fields?.state, "missing")

  const n = run(f.root, ["next", `env-setup-items/${id}`, "--json"])
  assert.equal(n.code, 0, n.stderr)
  const setupRun = JSON.parse(n.stdout).commands.find(x => x.name === "setup/run")
  assert.ok(setupRun, n.stdout)
  assert.deepEqual(setupRun.eligible, [id], "the binding gate reads the missing item by that same id")

  // set, the gate reads it done under the same id
  const done = run(f.root, ["next", `env-setup-items/${id}`, "--json"], { WIDGET_KEY: "synthetic" })
  assert.deepEqual(JSON.parse(done.stdout).commands.find(x => x.name === "setup/run").done, [id])
})

test("cr-dt-011 h4-scoped-ids-and-short-name-collision: two packages with one short name never merge their items", () => {
  const f = workspace({ compile: false })
  const a = install(f.root, "@scope-a/widget", pkg)
  writeItem(a, "widget-key", { name: "Widget key A", kind: "env-var", env: "WIDGET_KEY_A" })
  assert.equal(run(f.root, ["compile"]).code, 0)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: scope-a"])

  const b = install(f.root, "@scope-b/widget", pkg)
  writeItem(b, "widget-key", { name: "Widget key B", kind: "env-var", env: "WIDGET_KEY_B" })
  const c = run(f.root, ["compile"])
  const said = c.stdout + c.stderr
  if (c.code !== 0) {
    assert.match(said, /@scope-a\/widget/, `the refusal names the first package:\n${said}`)
    assert.match(said, /@scope-b\/widget/, `the refusal names the second package:\n${said}`)
    // the refused compile left the last good runtime: still only scope-a's item, under its name
    const l = listed(f.root)
    assert.deepEqual(
      Object.values(l).map(x => x.name),
      ["Widget key A"]
    )
    return
  }
  const l = listed(f.root)
  const names = Object.values(l).map(x => `${x.module}:${x.name}`)
  assert.equal(Object.keys(l).length, 2, `both items keep a record: ${names.join(", ")}`)
  assert.ok(
    names.includes("@scope-a/widget:Widget key A") && names.includes("@scope-b/widget:Widget key B"),
    names.join(", ")
  )
})

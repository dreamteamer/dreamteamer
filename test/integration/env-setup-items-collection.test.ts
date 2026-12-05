// The tenth system collection (cr-dt-011, ESI Q1: the operator raised the budget to ten): a fresh
// workspace compiles `env-setup-items` from the engine itself, internal, with its five kinds and the
// fields the engine computes on read declared virtual — so no record file can ever carry them.
import { test } from "node:test"
import assert from "node:assert/strict"
import { workspace } from "../helpers/ws.ts"
import { fieldsOf } from "../../src/record/descriptor.ts"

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

test("cr-dt-011 A8: a fresh workspace lists ten system collections, env-setup-items the tenth", () => {
  const f = workspace()
  const listed = JSON.parse(f.dt("list", "collections", "--json").stdout)
  const system = listed
    .filter(c => c.compiled?.module === "dreamteamer")
    .map(c => c.name)
    .sort()
  assert.deepEqual(system, [...NINE, "env-setup-items"].sort())
  const d = f.store.descriptor("env-setup-items")
  assert.equal(d.title, "Setup items")
  assert.equal(d.internal, true)
  assert.ok(d.display?.nav?.icon, "it draws an icon in the rail")
  const fields = fieldsOf(d)
  assert.deepEqual(fields.kind.enum, ["env-var", "path", "tool", "cache", "permission"])
  for (const v of ["module", "state", "detail", "verified", "next"]) assert.equal(fields[v]?.virtual, true, v)
  for (const a of ["name", "needed", "unit", "check", "action", "download", "builds", "grants_to", "env", "values"])
    assert.ok(fields[a] && !fields[a].virtual, `${a} is authored`)
})

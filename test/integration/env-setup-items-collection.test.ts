// The tenth system collection (cr-dt-011, ESI Q1: the operator raised the budget to ten): a fresh
// workspace compiles `env-setup-items` from the engine itself, internal, with its five kinds and the
// fields the engine computes on read declared virtual — so no record file can ever carry them.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, ENGINE_ROOT } from "../helpers/ws.ts"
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

test("cr-dt-011 A8: the engine ships exactly three commands and three bindings, and a fourth binding fails the budget", () => {
  const f = workspace()
  const own = (c: string) =>
    JSON.parse(f.dt("list", c, "--json").stdout)
      .filter(r => r.$file?.includes(`${c}/setup`) || r.id?.startsWith("setup"))
      .map(r => r.id)
      .sort()
  assert.deepEqual(own("commands"), ["setup/doctor", "setup/run", "setup/status"])
  assert.deepEqual(own("command-bindings"), [
    "setup-doctor--env-setup-items",
    "setup-run--env-setup-items",
    "setup-status--env-setup-items",
  ])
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
      path.join(copy, "command-bindings", "setup-extra--env-setup-items.command-binding.yaml"),
      "command: commands/setup/run\ncollection: collections/env-setup-items\nscope: collection\n"
    )
    const over = check()
    assert.notEqual(over.status, 0)
    assert.match(over.stdout, /✖ surface\.command-bindings\s+4 \/\s+3/)
  } finally {
    fs.rmSync(copy, { recursive: true, force: true })
  }
})

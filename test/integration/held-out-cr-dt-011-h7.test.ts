// rnd/tests/dreamteamer/cr-dt-011-h7-item-flag-edges — held-out, written by the test stage.
// `dt setup u1 --item <u2's item>` and `--item nope` apply nothing and name the item and the unit it
// belongs to (or that none has it); an owner item named with a unit item, in a terminal with --allow
// machine and --authorize, prints the owner's instruction, runs nothing for it, and applies only the
// unit item's action, once, after its consent.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace, git, readFile } from "../helpers/ws.ts"
import { run, ptyRun, install, writeItem, extensionEntry, underTmp } from "./held-out-cr-dt-011-lib.ts"

const unit = (id: string, actions: string[]) => `{
  id: "${id}", version: 1, inputs: [],
  inspect: () => ({ checks: [{ id: "${id}.cache", status: "missing", title: "cache", detail: "not built" }] }),
  plan: () => ({ actions: ${JSON.stringify(actions)}.map(a => ({ id: a, title: "run " + a, effects: [{ kind: "machine", detail: "a synthetic marker" }], runBy: "engine", state: "ready" })) }),
  apply: (ctx, action) => { logApply(ctx, action.id); return { ok: true, changed: [] } }
}`

const twoUnits = () => {
  const f = workspace({ compile: false })
  const dir = install(
    f.root,
    "@synthetic/twounit",
    { type: "module", files: ["entry.js", "env-setup-items"], dreamteamer: { extension: "./entry.js" } },
    { "entry.js": extensionEntry(`[${unit("h7-u1", ["u1-act", "u1-other"])}, ${unit("h7-u2", ["u2-act"])}]`) }
  )
  writeItem(dir, "u1-cache", {
    name: "U1 cache",
    kind: "cache",
    unit: "h7-u1",
    performer: "unit",
    check: "h7-u1.cache",
    action: "u1-act",
    builds: "h7-helper",
  })
  writeItem(dir, "u1-access", {
    name: "U1 access",
    kind: "permission",
    unit: "h7-u1",
    grant: "full-disk-access",
    grants_to: "h7-helper",
  })
  writeItem(dir, "u2-cache", {
    name: "U2 cache",
    kind: "cache",
    unit: "h7-u2",
    performer: "unit",
    check: "h7-u2.cache",
    action: "u2-act",
  })
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stdout + c.stderr)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: two units"])
  // every dt setup of this file runs in a workspace, and with a HOME, under the system temp folder
  const root = underTmp(f.root)
  const log = path.join(root, ".ho-log")
  return {
    f: { root },
    env: { HO_LOG: log },
    applied: () => (readFile(root, ".ho-log") ?? "").split("\n").filter(Boolean),
  }
}

test("cr-dt-011 h7-item-flag-edges: --item naming another unit's item applies nothing and names the item and its unit", () => {
  const { f, env, applied } = twoUnits()
  const r = run(f.root, ["setup", "h7-u1", "--item", "u2-cache", "--allow", "machine"], env)
  assert.notEqual(r.code, 0, r.stdout + r.stderr)
  const said = r.stdout + r.stderr
  assert.match(said, /u2-cache/, said)
  assert.match(said, /h7-u2/, `the message names the unit the item belongs to:\n${said}`)
  assert.deepEqual(applied(), [], "no action ran")
})

test("cr-dt-011 h7-item-flag-edges: --item naming an unknown item applies nothing and says no unit has it", () => {
  const { f, env, applied } = twoUnits()
  const r = run(f.root, ["setup", "h7-u1", "--item", "nope", "--allow", "machine"], env)
  assert.notEqual(r.code, 0, r.stdout + r.stderr)
  assert.match(r.stdout + r.stderr, /nope/, r.stdout + r.stderr)
  assert.deepEqual(applied(), [], "no action ran")
})

test("cr-dt-011 h7-item-flag-edges: an owner item named with a unit item prints its instruction and applies only the unit item, once", () => {
  const { f, env, applied } = twoUnits()
  const r = ptyRun(
    f.root,
    ["setup", "h7-u1", "--item", "u1-access", "--item", "u1-cache", "--allow", "machine", "--authorize"],
    "y",
    env
  )
  assert.equal(r.code, 0, r.stdout + r.stderr)
  assert.match(
    r.stdout,
    /System Settings › Privacy & Security › Full Disk Access: switch on h7-helper, and no other program/,
    r.stdout
  )
  assert.doesNotMatch(r.stdout, /✔ item:u1-access/, "nothing ran for the owner's item")
  assert.deepEqual(applied(), ["u1-act"], "only the named unit item's action ran, once")
  assert.ok(!fs.existsSync(path.join(f.root, ".env")) || !/H7/.test(readFile(f.root, ".env") ?? ""))
})

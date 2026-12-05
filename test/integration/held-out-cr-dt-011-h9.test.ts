// rnd/tests/dreamteamer/cr-dt-011-h9-one-id-two-modules — held-out, written by the plan review.
// Two installed packages declare one env id (ESI D18, as the env revision's review settles it):
// - they agree: one record, `modules` naming both, `needed` merged to required, the key once in
//   .env.example, and /setup:run eligible on it;
// - they differ in one must-agree field: the second package is refused naming the id, the field and
//   both packages, saying nothing was changed, and the last good record stays;
// - each names its own check: the record reads the least ready of them, on one dt doctor row with
//   each unit's evidence, and both units' status lines fold that one state;
// - each names an action: refused naming both packages and their units.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace, git, treeHash } from "../helpers/ws.ts"
import { run, install, writeItem, extensionEntry, listed, setupStatusOf, statusLine } from "./held-out-cr-dt-011-lib.ts"

const plain = { type: "module", files: ["env-items"], dreamteamer: {} }
const withUnit = { type: "module", files: ["entry.js", "env-items"], dreamteamer: { extension: "./entry.js" } }

/** A unit reporting one check with `status` and `detail`, and offering `actions`. */
const unit = (id: string, check: string, status: string, detail: string, actions: string[] = []) =>
  `{ id: ${JSON.stringify(id)}, version: 1, inputs: [], inspect: () => ({ checks: [{ id: ${JSON.stringify(check)}, status: ${JSON.stringify(status)}, title: ${JSON.stringify(check + " title")}, detail: ${JSON.stringify(detail)}, evidence: { at: "2026-01-01T00:00:00.000Z" } }] }), plan: () => ({ actions: ${JSON.stringify(actions)}.map(a => ({ id: a, title: "run " + a, effects: [{ kind: "machine", detail: "synthetic" }], runBy: "engine", state: "ready" })) }), apply: () => ({ ok: true, changed: [] }) }`

const getJson = (root: string, ref: string): Record<string, any> => {
  const r = run(root, ["get", ref, "--json"])
  assert.equal(r.code, 0, `dt get ${ref}: exit ${r.code}\n${r.stderr}`)
  const got = JSON.parse(r.stdout)
  return { ...(got.fields ?? {}), ...got }
}

test("cr-dt-011 h9-one-id-two-modules: two packages that agree on one key make one record naming both", () => {
  const f = workspace({ compile: false })
  const left = install(f.root, "@synthetic/h9left", plain)
  const right = install(f.root, "@synthetic/h9right", plain)
  writeItem(left, "H9_SHARED", {
    name: "Shared key",
    description: "A synthetic shared key.",
    kind: "env-var",
    needed: "optional",
  })
  writeItem(right, "H9_SHARED", {
    name: "Shared key",
    description: "A synthetic shared key.",
    kind: "env-var",
    needed: "required",
  })
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, `two agreeing declarations of one key were refused:\n${c.stdout}${c.stderr}`)

  const l = listed(f.root)
  assert.deepEqual(Object.keys(l), ["H9_SHARED"], `one record for the key: ${Object.keys(l).join(", ")}`)
  assert.deepEqual(l.H9_SHARED.modules, ["@synthetic/h9left", "@synthetic/h9right"], "modules names both, sorted")
  const got = getJson(f.root, "env/H9_SHARED")
  assert.equal(got.needed, "required", "required if any declaration says so")
  assert.equal(got.state, "missing", "unset, and required")

  const example = fs.readFileSync(path.join(f.root, ".env.example"), "utf8")
  assert.equal(example.split(/\r?\n/).filter(x => /^H9_SHARED=/.test(x)).length, 1, `.env.example:\n${example}`)

  const n = run(f.root, ["next", "env/H9_SHARED", "--json"])
  assert.equal(n.code, 0, n.stderr)
  assert.deepEqual(JSON.parse(n.stdout).commands.find(x => x.name === "setup/run")?.eligible, ["H9_SHARED"])
})

for (const [field, l, r] of [
  ["values", { values: ["a", "b"] }, { values: ["a", "c"] }],
  ["default", { needed: "optional", default: "a" }, { needed: "optional", default: "b" }],
] as const)
  test(`cr-dt-011 h9-one-id-two-modules: a second package whose ${field} differs is refused, and the record stays as it was`, () => {
    const f = workspace({ compile: false })
    const left = install(f.root, "@synthetic/h9left", plain)
    writeItem(left, "H9_PICK", { name: "Pick", kind: "env-var", ...l })
    const c1 = run(f.root, ["compile"])
    assert.equal(c1.code, 0, c1.stdout + c1.stderr)
    git(f.root, ["add", "-A"])
    git(f.root, ["commit", "-qm", "fixture: h9left"])

    const right = install(f.root, "@synthetic/h9right", plain)
    writeItem(right, "H9_PICK", { name: "Pick", kind: "env-var", ...r })
    const c2 = run(f.root, ["compile"])
    const said = c2.stdout + c2.stderr
    assert.notEqual(c2.code, 0, `declarations differing in ${field} compiled:\n${said}`)
    assert.match(said, /H9_PICK/, `the refusal names the id:\n${said}`)
    assert.match(said, new RegExp(`\\b${field}\\b`), `the refusal names the field:\n${said}`)
    assert.match(said, /h9left/, `the refusal names the first package:\n${said}`)
    assert.match(said, /h9right/, `the refusal names the incoming package:\n${said}`)
    assert.match(
      said,
      /nothing was changed|left as it was/i,
      `the refusal says the workspace was left as it was:\n${said}`
    )

    const after = listed(f.root)
    assert.deepEqual(Object.keys(after), ["H9_PICK"], Object.keys(after).join(", "))
    assert.deepEqual(after.H9_PICK.modules, ["@synthetic/h9left"], "the last good record, from the first package only")
  })

test("cr-dt-011 h9-one-id-two-modules: two packages naming their own check read the least ready, on one doctor row with each unit's evidence", () => {
  const f = workspace({ compile: false })
  const left = install(f.root, "@synthetic/h9left", withUnit, {
    "entry.js": extensionEntry(`[${unit("h9-left", "h9-left.cache", "ready", "h9 left evidence sees it")}]`),
  })
  const right = install(f.root, "@synthetic/h9right", withUnit, {
    "entry.js": extensionEntry(`[${unit("h9-right", "h9-right.cache", "missing", "h9 right evidence lacks it")}]`),
  })
  writeItem(left, "h9-cache", { name: "H9 shared cache", kind: "cache", unit: "h9-left", check: "h9-left.cache" })
  writeItem(right, "h9-cache", { name: "H9 shared cache", kind: "cache", unit: "h9-right", check: "h9-right.cache" })
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, `two declarations each naming its own check were refused:\n${c.stdout}${c.stderr}`)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: h9 two checks"])
  const before = treeHash(f.root)

  const l = listed(f.root)
  assert.deepEqual(Object.keys(l), ["h9-cache"], Object.keys(l).join(", "))
  assert.equal(
    l["h9-cache"].state,
    "missing",
    `the least ready of ready and missing: ${l["h9-cache"].state} (${l["h9-cache"].detail})`
  )
  const got = getJson(f.root, "env/h9-cache")
  assert.deepEqual(got.units, ["h9-left", "h9-right"], "one unit per declaring module, in module order")
  assert.equal(got.unit, "h9-left", "no action: the first declaration's unit")

  const ss = setupStatusOf(f.root)
  assert.equal(ss.code, 0, ss.stderr)
  assert.equal(JSON.parse(ss.stdout).items.find(x => x.id === "h9-cache")?.state, "missing", "setupStatus agrees")

  const d = run(f.root, ["doctor"])
  assert.equal(d.code, 0, d.stderr)
  const rows = d.stdout.split("\n").filter(x => x.includes("H9 shared cache"))
  assert.equal(rows.length, 1, `one doctor row for the record, never one per check:\n${d.stdout}`)
  assert.doesNotMatch(rows[0], /✔/, `the row reads ready: ${rows[0]}`)
  assert.match(d.stdout, /h9 left evidence sees it/, `the row carries the left unit's evidence:\n${d.stdout}`)
  assert.match(d.stdout, /h9 right evidence lacks it/, `the row carries the right unit's evidence:\n${d.stdout}`)

  const s = run(f.root, ["status"])
  assert.equal(s.code, 0, s.stderr)
  for (const u of ["h9-left", "h9-right"]) {
    const line = statusLine(s.stdout, u)
    assert.notEqual(line, "", `dt status shows ${u}:\n${s.stdout}`)
    assert.doesNotMatch(line, new RegExp(`^ {2}${u}\\s+ready\\b`), `${u} folds the one missing record: ${line}`)
  }
  assert.equal(treeHash(f.root), before, "the reads changed no file")
})

test("cr-dt-011 h9-one-id-two-modules: two packages each naming an action for one id are refused, naming both packages and their units", () => {
  const f = workspace({ compile: false })
  const left = install(f.root, "@synthetic/h9left", withUnit, {
    "entry.js": extensionEntry(`[${unit("h9a-left", "h9a-left.built", "missing", "not built", ["build-left"])}]`),
  })
  writeItem(left, "h9-built", {
    name: "H9 built",
    kind: "cache",
    unit: "h9a-left",
    performer: "unit",
    check: "h9a-left.built",
    action: "build-left",
  })
  const c1 = run(f.root, ["compile"])
  assert.equal(c1.code, 0, c1.stdout + c1.stderr)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: h9left action"])

  const right = install(f.root, "@synthetic/h9right", withUnit, {
    "entry.js": extensionEntry(`[${unit("h9a-right", "h9a-right.built", "missing", "not built", ["build-right"])}]`),
  })
  writeItem(right, "h9-built", {
    name: "H9 built",
    kind: "cache",
    unit: "h9a-right",
    performer: "unit",
    check: "h9a-right.built",
    action: "build-right",
  })
  const c2 = run(f.root, ["compile"])
  const said = c2.stdout + c2.stderr
  assert.notEqual(c2.code, 0, `two actions for one id compiled:\n${said}`)
  assert.match(said, /h9-built/, `the refusal names the id:\n${said}`)
  assert.match(said, /h9left/, said)
  assert.match(said, /h9right/, said)
  assert.match(said, /h9a-left/, `the refusal names the first package's unit:\n${said}`)
  assert.match(said, /h9a-right/, `the refusal names the incoming package's unit:\n${said}`)
  const after = listed(f.root)
  assert.deepEqual(after["h9-built"]?.modules, ["@synthetic/h9left"], "the last good record stays")
})

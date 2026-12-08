// One id declared by two modules is one record (cr-dt-011, ESI D18 and the env revision's review): the
// built record lists both modules and their units; needed, needed_by, depends_on merge; reference holds
// only if every declaration sets it; the text comes from the first module, a differing one a warning
// naming both files. A must-agree field that differs (performer among them) is refused the way D9
// refuses, naming the field. Two checks read the least ready on one doctor row with each unit's
// evidence; two actions are refused; the declaration with the action gives `unit`; every listed unit's
// plan writes an engine-performed key. Synthetic packages; every workspace and HOME under the temp folder.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, writeModule, ENGINE_ROOT, git, readFile, treeHash } from "../helpers/ws.ts"
import { dump, load } from "../../src/lib/yaml.ts"

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dt-items-one-id-"))
after(() => fs.rmSync(scratch, { recursive: true, force: true }))

const run = (root: string, args: string[], env: Record<string, string> = {}) => {
  const home = path.join(root, ".home")
  fs.mkdirSync(home, { recursive: true })
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    killSignal: "SIGKILL",
    env: {
      PATH: process.env.PATH ?? "",
      HOME: home,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid",
      ...env,
    },
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }
}

const writeItem = (dir: string, id: string, fields: Record<string, unknown>) => {
  fs.mkdirSync(path.join(dir, "env-items"), { recursive: true })
  fs.writeFileSync(path.join(dir, "env-items", `${id}.item.yaml`), dump(fields))
}

/** A synthetic package in node_modules, declared in the workspace's dependencies; `entry` makes it an extension. */
const install = (root: string, name: string, version: string, entry?: string): string => {
  const dir = path.join(root, "node_modules", name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name,
      version,
      type: "module",
      dreamteamer: entry ? { extension: "./entry.js" } : {},
      files: ["entry.js", "env-items"],
    })
  )
  if (entry) fs.writeFileSync(path.join(dir, "entry.js"), entry)
  const pkgFile = path.join(root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.dependencies = { ...pkg.dependencies, [name]: version }
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  return dir
}

/** A unit reporting one check `<unit>.uv` in the status given, with an action `install-uv` when asked. */
const unitEntry = (unit: string, status: string, detail: string, action = false) => `export const apiVersion = 1
const inspect = () => ({ checks: [{ id: "${unit}.uv", status: "${status}", title: "uv", detail: "${detail}"${status === "ready" ? ', evidence: { at: "2026-01-01T00:00:00.000Z" }' : ""} }] })
const plan = () => ({ actions: ${action ? `[{ id: "install-uv", title: "install uv", effects: [{ kind: "machine", detail: "uv" }], runBy: "engine", state: "ready" }]` : "[]"} })
const apply = () => ({ ok: true, changed: [] })
export default () => ({ setup: [{ id: "${unit}", version: 1, inputs: [], inspect, plan, apply }] })
`
const block = (out: string, name: string): string => {
  const lines = out.split("\n")
  const at = lines.findIndex(l => l.startsWith(`${name} — `))
  if (at === -1) return ""
  const rest = lines.slice(at + 1)
  const end = rest.findIndex(l => !l.startsWith("  "))
  return [lines[at], ...rest.slice(0, end === -1 ? rest.length : end)].join("\n")
}
const setupLine = (out: string, unit: string): string =>
  (out.split("setup:\n")[1] ?? "").split("\n").find(l => new RegExp(`^ {2}(› )?${unit}\\s`).test(l)) ?? ""
const built = (root: string, id: string) =>
  load<Record<string, unknown>>(
    fs.readFileSync(path.join(root, ".dreamteamer", "env-items", `${id}.item.yaml`), "utf8")
  )

test("cr-dt-011 one id two modules: agreeing declarations build one record; text from the first module, a differing one warned", () => {
  const f = workspace({ compile: false })
  // module ids sort tool-b after kit-a: the record's modules, units and text follow that order
  writeItem(writeModule(f.root, "tool-b"), "SHARED_KEY", {
    name: "Shared key (tool)",
    description: "The key, as the tool says it",
    kind: "env-var",
    needed: "required",
    needed_by: ["skills/tool-skill"],
  })
  writeItem(writeModule(f.root, "kit-a"), "SHARED_KEY", {
    name: "Shared key",
    description: "The key both modules read",
    kind: "env-var",
    needed: "optional",
    needed_by: ["skills/kit-skill"],
    reference: true,
  })
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stderr + c.stdout)
  const said = c.stderr + c.stdout
  assert.match(
    said,
    /env\/SHARED_KEY: name differs between modules\/kit-a\/env-items\/SHARED_KEY\.item\.yaml \(kit-a\) and modules\/tool-b\/env-items\/SHARED_KEY\.item\.yaml \(tool-b\) — the record takes kit-a's/,
    said
  )
  assert.match(said, /env\/SHARED_KEY: description differs between/, said)
  const r = built(f.root, "SHARED_KEY")
  assert.equal(r.name, "Shared key", "text from the first module in id order")
  assert.equal(r.env, "SHARED_KEY")
  assert.deepEqual(r.modules, ["kit-a", "tool-b"])
  assert.deepEqual(r.units, ["kit-a", "tool-b"], "units aligned with modules")
  assert.equal(r.unit, "kit-a", "no action anywhere: the first module's unit")
  assert.equal(r.needed, "required", "required if any declaration says so")
  assert.deepEqual(r.needed_by, ["skills/kit-skill", "skills/tool-skill"])
  assert.equal(r.reference, undefined, "reference holds only if every declaration sets it")
  assert.match(
    readFile(f.root, ".env.example") ?? "",
    /The key both modules read/,
    ".env.example takes the record's description"
  )
  assert.equal(fs.readdirSync(path.join(f.root, ".dreamteamer", "env-items")).length, 1, "one record")

  // a key the engine performs: every listed unit's plan writes it
  for (const unit of ["kit-a", "tool-b"]) {
    fs.rmSync(path.join(f.root, ".env"), { force: true })
    const s = run(f.root, ["setup", unit, "--item", "SHARED_KEY", "--input", `SHARED_KEY=${unit}-value`])
    assert.equal(s.code, 0, s.stderr + s.stdout)
    assert.match(readFile(f.root, ".env") ?? "", new RegExp(`^SHARED_KEY=${unit}-value$`, "m"), unit)
  }
})

test("cr-dt-011 one id two modules: a must-agree field that differs is refused naming the field, both packages and the version to stay on; the workspace left as it was", () => {
  const f = workspace({ compile: false })
  const kit = install(f.root, "@acme/kit", "1.0.0")
  writeItem(kit, "SHARED_HOME", { name: "Shared home", kind: "path", performer: "engine" })
  assert.equal(run(f.root, ["compile"]).code, 0)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: kit compiled"])
  const before = treeHash(f.root)

  const other = install(f.root, "@other/tool", "2.3.0")
  writeItem(other, "SHARED_HOME", { name: "Shared home", kind: "path", performer: "unit" })
  const c = run(f.root, ["compile"])
  assert.notEqual(c.code, 0)
  const said = c.stderr + c.stdout
  assert.match(
    said,
    /env\/SHARED_HOME: performer differs between node_modules\/@acme\/kit\/env-items\/SHARED_HOME\.item\.yaml \(@acme\/kit\) and node_modules\/@other\/tool\/env-items\/SHARED_HOME\.item\.yaml \(@other\/tool\)/,
    said
  )
  assert.match(
    said,
    /nothing was changed; stay on the @other\/tool version installed before \(not 2\.3\.0\), and ask its author to rename its id or match the declaration/,
    said
  )
  fs.rmSync(other, { recursive: true, force: true })
  git(f.root, ["checkout", "--", "package.json"])
  assert.equal(treeHash(f.root), before, "a refused compile wrote nothing")

  // the other must-agree fields refuse the same way
  for (const [field, a, b] of [
    ["kind", "path", "env-var"],
    ["secret", undefined, true],
    ["default", "~/a", "~/b"],
  ] as const) {
    const g = workspace({ compile: false })
    writeItem(writeModule(g.root, "kit"), "SHARED_X", {
      name: "x",
      kind: "path",
      ...(field === "kind" ? { kind: a } : { [field]: a }),
    })
    writeItem(writeModule(g.root, "tool"), "SHARED_X", {
      name: "x",
      kind: "path",
      ...(field === "kind" ? { kind: b } : { [field]: b }),
    })
    const r = run(g.root, ["compile"])
    assert.notEqual(r.code, 0, field)
    assert.match(r.stderr + r.stdout, new RegExp(`env/SHARED_X: ${field} differs between`), field)
  }
})

test("cr-dt-011 one id two modules: two checks read the least ready on one doctor row with each unit's evidence; two actions are refused", () => {
  const f = workspace({ compile: false })
  const a = install(f.root, "@acme/alpha", "1.0.0", unitEntry("alpha", "ready", "uv 0.5 on PATH"))
  const b = install(f.root, "@acme/beta", "1.0.0", unitEntry("beta", "missing", "uv not found", true))
  writeItem(a, "uv", { name: "uv", kind: "tool", check: "alpha.uv" })
  writeItem(b, "uv", { name: "uv", kind: "tool", check: "beta.uv", action: "install-uv" })
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stderr + c.stdout)
  const r = built(f.root, "uv")
  assert.deepEqual(r.modules, ["@acme/alpha", "@acme/beta"])
  assert.deepEqual(r.units, ["alpha", "beta"])
  assert.equal(r.unit, "beta", "the declaration with the action gives the unit")
  assert.deepEqual(r.checks, [
    { unit: "alpha", check: "alpha.uv" },
    { unit: "beta", check: "beta.uv" },
  ])
  assert.equal(r.action, "install-uv")

  const got = JSON.parse(run(f.root, ["get", "env/uv", "--json"]).stdout)
  assert.equal(got.state, "missing", "the least ready of its checks")
  assert.equal(got.next, "dt setup beta --item uv")
  const d = run(f.root, ["doctor"]).stdout
  assert.equal(d.split("\n").filter(l => /^\s+[✔⚠✖] uv\b/.test(l)).length, 1, `one row for the id\n${d}`)
  assert.match(d, /⚠ uv \(needed by alpha, beta\) {2}.*alpha: uv 0\.5 on PATH.*beta: uv not found/, d)
  assert.match(block(d, "alpha").split("\n")[0], /^alpha — DEGRADED$/, "the other unit's heading folds the row")
  const s = run(f.root, ["status"]).stdout
  for (const unit of ["alpha", "beta"]) assert.match(setupLine(s, unit), /configured\s+uv missing/, `${unit}\n${s}`)

  // a second action for the same id is refused, naming both modules and their units
  writeItem(a, "uv", { name: "uv", kind: "tool", check: "alpha.uv", action: "install-uv" })
  const two = run(f.root, ["compile"])
  assert.notEqual(two.code, 0)
  assert.match(
    two.stderr + two.stdout,
    /env\/uv: two declarations name an action — @acme\/alpha \(unit alpha\) and @acme\/beta \(unit beta\); one requirement has one action/
  )
})

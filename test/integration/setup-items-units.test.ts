// Setup items assembled into their units (cr-dt-011, ESI D1 D8 D9): an item's row folds into its unit's
// one `dt status` line and is its own `dt doctor` row; a package with items and no unit gets a unit the
// engine synthesizes under its short name, so `dt setup <short> --input K=v` writes `.env`; a workspace
// with no items prints the setup section 0.56.0 printed, byte for byte. Synthetic fixtures throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, writeModule, withProbeSetup, ENGINE_ROOT, git, readFile, treeHash } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const GOLDEN = path.join(ENGINE_ROOT, "test", "fixtures", "golden", "status-setup-0.56.0.txt")

const run = (root: string, args: string[], env: Record<string, string> = {}, bin = BIN) => {
  const home = path.join(root, ".home")
  fs.mkdirSync(home, { recursive: true })
  const r = spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    killSignal: "SIGKILL",
    env: {
      PATH: process.env.PATH,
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

/** The SETUP section of `dt status` (the modules section above it lists the same names). */
const setupSection = (out: string): string => out.split("setup:\n")[1] ?? ""
const line = (out: string, unit: string): string =>
  setupSection(out)
    .split("\n")
    .find(l => new RegExp(`^  ${unit}\\s`).test(l)) ?? ""
/** One capability's block of `dt doctor`: its heading and the rows under it. */
const block = (out: string, name: string): string => {
  const at = out.split("\n").findIndex(l => l.startsWith(`${name} — `))
  if (at === -1) return ""
  const rest = out.split("\n").slice(at + 1)
  const end = rest.findIndex(l => !l.startsWith("  "))
  return [out.split("\n")[at], ...rest.slice(0, end === -1 ? rest.length : end)].join("\n")
}

const install = (root: string, name: string, manifest: Record<string, unknown>, files: Record<string, string> = {}) => {
  const dir = path.join(root, "node_modules", name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", ...manifest }))
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), text)
  }
  const pkgFile = path.join(root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.dependencies = { ...pkg.dependencies, [name]: "1.0.0" }
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  return dir
}

/** Today's module shapes, no items anywhere: a setup unit, an extension with no unit, a plain module, the workspace's own. */
const todaysShapes = () => {
  const f = workspace({ compile: false })
  withProbeSetup(f.root)
  install(
    f.root,
    "plain-kit",
    { files: ["ext.js"], dreamteamer: { extension: "./ext.js", env: ["KIT_TOKEN"], vars: ["KIT_HOME"] } },
    { "ext.js": 'export default () => ({ doctor: () => [{ label: "kit", state: "ok" }] });' }
  )
  install(f.root, "plain-data", { files: ["collections"], dreamteamer: { vars: ["DATA_ROOT"] } })
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: today's shapes"])
  return f
}

test("cr-dt-011 line 1: a module with no code and two items: one folded status line, a doctor row per item, setup reads a key the shell holds and never copies it into .env", () => {
  const f = workspace({ compile: false })
  const kit = writeModule(f.root, "kit")
  writeItem(kit, "KIT_TOKEN", { name: "Kit token", kind: "env-var", secret: true })
  writeItem(kit, "kit-cli", { name: "Kit CLI", kind: "tool", tool: { name: "kit-cli-synthetic-absent" } })
  assert.equal(run(f.root, ["compile"]).code, 0)

  const s = run(f.root, ["status"])
  assert.equal(s.code, 0, s.stderr)
  const kitLines = setupSection(s.stdout)
    .split("\n")
    .filter(l => /^ {2}kit\s/.test(l))
  assert.equal(kitLines.length, 1, setupSection(s.stdout))
  assert.match(kitLines[0], /^ {2}kit\s+configured\s+Kit token missing · Kit CLI missing\s+→ dt env set KIT_TOKEN$/)

  const d = run(f.root, ["doctor"])
  const rows = block(d.stdout, "kit").split("\n").slice(1)
  assert.equal(rows.length, 2, d.stdout)
  assert.match(rows.join("\n"), /⚠ Kit token {2}KIT_TOKEN is unset — fix: dt env set KIT_TOKEN/)
  assert.match(
    rows.join("\n"),
    /⚠ Kit CLI {2}kit-cli-synthetic-absent is not on PATH — fix: dt setup kit --item kit-cli/
  )

  // a secret is never given --input (cr-dt-012 line 18); the shell holds it, so setup reads it there and never
  // copies it into .env (ENV D16, cr-dt-012 h7) — typed at the hidden prompt it is written (cr-dt-012 l18)
  const r = run(f.root, ["setup", "kit"], { KIT_TOKEN: "synthetic-value" })
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.doesNotMatch(readFile(f.root, ".env") ?? "", /KIT_TOKEN/)
  assert.doesNotMatch(r.stdout + r.stderr, /synthetic-value/, "a secret's value never prints")
  assert.match(block(run(f.root, ["doctor"], { KIT_TOKEN: "synthetic-value" }).stdout, "kit"), /✔ Kit token {2}set/)
})

test("cr-dt-011 line 8: with no items, the setup section is 0.56.0's byte for byte; one own item adds exactly one line", () => {
  const f = todaysShapes()
  // regenerate the golden: DT_GOLDEN_BIN=<a 0.56.0 bin/dreamteamer.js> node scripts/run-named.ts 'cr-dt-011 line 8'
  const golden = process.env.DT_GOLDEN_BIN
  if (golden) {
    assert.equal(run(f.root, ["compile"], {}, golden).code, 0)
    fs.mkdirSync(path.dirname(GOLDEN), { recursive: true })
    fs.writeFileSync(GOLDEN, setupSection(run(f.root, ["status"], {}, golden).stdout))
    fs.rmSync(path.join(f.root, ".dreamteamer"), { recursive: true, force: true })
  }
  assert.equal(run(f.root, ["compile"]).code, 0)
  const before = setupSection(run(f.root, ["status"]).stdout)
  assert.equal(before, fs.readFileSync(GOLDEN, "utf8"))

  writeItem(path.join(f.root, "modules", "default"), "OWN_KEY", { name: "Own key", kind: "env-var" })
  assert.equal(run(f.root, ["compile"]).code, 0)
  const after = setupSection(run(f.root, ["status"]).stdout).split("\n")
  const added = after.filter(l => !before.split("\n").includes(l))
  assert.equal(after.length, before.split("\n").length + 1, after.join("\n"))
  assert.equal(added.length, 1, added.join("\n"))
  assert.match(added[0], /^ {2}default\s+configured\s+Own key missing/)
})

test("cr-dt-011 line 10: two items in the workspace's own module: one folded status line, two doctor rows", () => {
  const f = workspace({ compile: false })
  const own = path.join(f.root, "modules", "default")
  writeItem(own, "OWN_KEY", { name: "Own key", kind: "env-var" })
  writeItem(own, "OWN_DIR", { name: "Own folder", kind: "path" })
  assert.equal(run(f.root, ["compile"]).code, 0)
  const env = { OWN_DIR: f.root }
  const s = setupSection(run(f.root, ["status"], env).stdout)
  const lines = s.split("\n").filter(l => /^ {2}default\s/.test(l))
  assert.equal(lines.length, 1, s)
  assert.match(lines[0], /^ {2}default\s+configured\s+Own key missing/)
  const rows = block(run(f.root, ["doctor"], env).stdout, "default")
    .split("\n")
    .slice(1)
  assert.equal(rows.length, 2, rows.join("\n"))
  assert.match(rows.join("\n"), /⚠ Own key {2}OWN_KEY is unset/)
  assert.match(rows.join("\n"), /✔ Own folder {2}exists/)
})

test("cr-dt-011 A6: a no-unit package named like another package's unit is refused, the workspace left as it was; with unit set each setup runs its own", () => {
  const f = workspace({ compile: false })
  withProbeSetup(f.root)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: probe"])
  assert.equal(run(f.root, ["compile"]).code, 0)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: compiled"])
  const before = treeHash(f.root)

  // a package with items and no unit would synthesize the unit "probe": the probe package's unit
  const other = install(f.root, "@other/probe", { files: ["env-items"], dreamteamer: {} })
  writeItem(other, "OTHER_KEY", { name: "Other key", kind: "env-var" })
  const c = run(f.root, ["compile"])
  assert.notEqual(c.code, 0)
  assert.match(
    c.stderr + c.stdout,
    /setup unit "probe" is claimed by @probe\/setup and by the setup items of @other\/probe@1\.0\.0 — nothing was changed/
  )
  fs.rmSync(other, { recursive: true, force: true })
  git(f.root, ["checkout", "--", "package.json"])
  assert.equal(treeHash(f.root), before, "a refused compile wrote nothing")

  // the same package, its items naming their own unit: each `dt setup` runs its own
  const named = install(f.root, "@other/probe", { files: ["env-items"], dreamteamer: {} })
  writeItem(named, "OTHER_KEY", { name: "Other key", kind: "env-var", unit: "other-probe" })
  assert.equal(run(f.root, ["compile"]).code, 0)
  const r = run(f.root, ["setup", "other-probe", "--input", "OTHER_KEY=synthetic"])
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.match(readFile(f.root, ".env") ?? "", /^OTHER_KEY=synthetic$/m)
  assert.doesNotMatch(readFile(f.root, ".env") ?? "", /PROBE_/, "the other unit wrote nothing of probe's")
  const p = run(f.root, ["setup", "probe", "--input", "label=demo"])
  assert.equal(p.code, 0, p.stderr + p.stdout)
  assert.match(p.stdout, /make-home — wrote \.env \(PROBE_HOME, PROBE_LABEL\)/)
})

test("cr-dt-011 shared key: one key two packages' items need is one doctor row naming both modules", () => {
  const f = workspace({ compile: false })
  for (const m of ["kit", "tool"])
    writeItem(writeModule(f.root, m), "SHARED_KEY", { name: "Shared key", kind: "env-var" })
  assert.equal(run(f.root, ["compile"]).code, 0)
  const d = run(f.root, ["doctor"]).stdout
  assert.equal(d.match(/Shared key/g)?.length, 1, d)
  assert.match(d, /⚠ Shared key \(needed by kit, tool\) {2}SHARED_KEY is unset/)
})

test("cr-dt-011 cr1 doctor shared heading: a key two modules' items share is one row naming both, and neither heading reads READY while it is unset", () => {
  const f = workspace({ compile: false })
  writeItem(writeModule(f.root, "kit"), "SHARED_KEY", {
    name: "Shared key",
    kind: "env-var",
    needed: "required",
  })
  writeItem(writeModule(f.root, "tool"), "SHARED_KEY", {
    name: "Shared key",
    kind: "env-var",
    needed: "optional",
  })
  assert.equal(run(f.root, ["compile"]).code, 0)
  const d = run(f.root, ["doctor"]).stdout
  assert.equal(d.match(/Shared key/g)?.length, 1, d)
  assert.match(d, /⚠ Shared key \(needed by kit, tool\) {2}SHARED_KEY is unset/)
  for (const m of ["kit", "tool"]) {
    assert.notEqual(block(d, m), "", `${m} has a block\n${d}`)
    assert.match(block(d, m).split("\n")[0], new RegExp(`^${m} — DEGRADED$`), d)
  }
  const json = JSON.parse(run(f.root, ["doctor", "--json"]).stdout)
  assert.equal(json.capabilities.find(c => c.name === "tool").verdict, "DEGRADED")
  // set, the row is ready and both headings read READY again
  fs.writeFileSync(path.join(f.root, ".env"), "SHARED_KEY=synthetic\n")
  const ok = run(f.root, ["doctor"]).stdout
  for (const m of ["kit", "tool"]) assert.match(block(ok, m).split("\n")[0], new RegExp(`^${m} — READY$`), ok)
})

test("cr-dt-011 cr1 mixed unit: in a package with no unit, items naming the unit in part all join that one unit with a state", () => {
  const f = workspace({ compile: false })
  const mix = writeModule(f.root, "mixkit")
  writeItem(mix, "MIX_ALPHA", { name: "Alpha key", kind: "env-var" })
  writeItem(mix, "MIX_BETA", { name: "Beta key", kind: "env-var", unit: "mixunit" })
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stderr + c.stdout)

  const listed = JSON.parse(run(f.root, ["list", "env", "--json"]).stdout)
  for (const id of ["MIX_ALPHA", "MIX_BETA"]) {
    const x = listed.find(i => i.id === id)
    assert.ok(x, `${id} is listed`)
    assert.deepEqual(x.modules, ["mixkit"], `${id} has its module`)
    assert.equal(x.state, "missing", `${id} reads a state`)
    assert.match(x.next, /^dt setup mixunit --item /, `${id} is set up through the one unit`)
  }
  const s = run(f.root, ["status"]).stdout
  assert.match(line(s, "mixunit"), /Alpha key missing · Beta key missing/, s)
  assert.equal(line(s, "mixkit"), "", "no second unit under the short name")
  const rows = block(run(f.root, ["doctor"]).stdout, "mixunit")
    .split("\n")
    .slice(1)
  assert.equal(rows.length, 2, rows.join("\n"))
  const r = run(f.root, ["setup", "mixunit", "--input", "MIX_ALPHA=a", "--input", "MIX_BETA=b"])
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.match(readFile(f.root, ".env") ?? "", /^MIX_ALPHA=a$/m)
  assert.match(readFile(f.root, ".env") ?? "", /^MIX_BETA=b$/m)
})

test("cr-dt-011 cr1 collision incoming: two item-only packages on one synthesized id: the refusal names the incoming package to stay off and to fix", () => {
  const f = workspace({ compile: false })
  const kit = install(f.root, "twokit", { files: ["env-items"], dreamteamer: {} })
  writeItem(kit, "TWO_ONE", { name: "One", kind: "env-var" })
  assert.equal(run(f.root, ["compile"]).code, 0)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: twokit compiled"])

  // the incoming package sorts first, so it claims "twokit" before the package already installed does
  const other = install(f.root, "@other/twokit", { version: "2.3.0", files: ["env-items"], dreamteamer: {} })
  writeItem(other, "TWO_TWO", { name: "Two", kind: "env-var" })
  const c = run(f.root, ["compile"])
  assert.notEqual(c.code, 0)
  const said = c.stderr + c.stdout
  assert.match(
    said,
    /setup unit "twokit" is claimed by the setup items of twokit and by the setup items of @other\/twokit@2\.3\.0 — nothing was changed; stay on the @other\/twokit version installed before, and ask its author to set unit: on its items/,
    said
  )
  assert.doesNotMatch(said, /twokit@1\.0\.0/, "the package already installed is not the one blamed")
})

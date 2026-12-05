// The test stage's fix pass on setup items (cr-dt-011): a unit whose inspect hangs costs each read one
// bounded wait and its items read no evidence, never ready from a late answer; one check id reported
// twice reads its worse state in every verb; a secret-path key's value is printed by no read and no
// refusal; `--item` naming another unit's item names that unit and its command. Synthetic packages
// only; every workspace and HOME sits under the system temp folder.
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, writeModule, ENGINE_ROOT, git, readFile } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const API = path.join(ENGINE_ROOT, "dist", "api.js")
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dt-items-fix-"))
after(() => fs.rmSync(scratch, { recursive: true, force: true }))

/** A fresh workspace copied under the system temp folder, with its own HOME. */
const tmpWorkspace = (): string => {
  const f = workspace({ compile: false })
  const root = fs.mkdtempSync(path.join(scratch, "ws-"))
  fs.cpSync(f.root, root, { recursive: true, dereference: false, verbatimSymlinks: true })
  fs.mkdirSync(path.join(root, ".home"), { recursive: true })
  return root
}

const envOf = (root: string, extra: Record<string, string>) => ({
  PATH: process.env.PATH ?? "",
  HOME: path.join(root, ".home"),
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.invalid",
  ...extra,
})

const run = (root: string, args: string[], env: Record<string, string> = {}) => {
  const t = Date.now()
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 90_000,
    killSignal: "SIGKILL",
    env: envOf(root, env),
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", ms: Date.now() - t }
}

/** `setupStatus` as the app host calls it, in its own process. */
const setupStatusOf = (root: string, env: Record<string, string> = {}) => {
  const t = Date.now()
  const r = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const api = await import(${JSON.stringify(API)}); const ws = await api.openWorkspace(process.cwd()); process.stdout.write(JSON.stringify(api.setupStatus(ws)))`,
    ],
    { cwd: root, encoding: "utf8", timeout: 90_000, killSignal: "SIGKILL", env: envOf(root, env) }
  )
  assert.equal(r.status, 0, r.stderr)
  return { out: JSON.parse(r.stdout), text: r.stdout, ms: Date.now() - t }
}

const writeItem = (dir: string, name: string, fields: Record<string, unknown>) => {
  fs.mkdirSync(path.join(dir, "env-setup-items"), { recursive: true })
  fs.writeFileSync(path.join(dir, "env-setup-items", `${name}.env-setup-item.yaml`), dump(fields))
}

/** A synthetic extension package in node_modules, declared in the workspace's dependencies. */
const install = (root: string, name: string, entry: string): string => {
  const dir = path.join(root, "node_modules", name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name,
      version: "1.0.0",
      type: "module",
      dreamteamer: { extension: "./entry.js" },
      files: ["entry.js", "env-setup-items"],
    })
  )
  fs.writeFileSync(path.join(dir, "entry.js"), entry)
  const pkgFile = path.join(root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.dependencies = { ...pkg.dependencies, [name]: "1.0.0" }
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  return dir
}

const compiled = (root: string) => {
  const c = run(root, ["compile"])
  assert.equal(c.code, 0, c.stderr + c.stdout)
  git(root, ["add", "-A"])
  git(root, ["commit", "-qm", "fixture"])
}

const setupLine = (out: string, unit: string): string =>
  (out.split("setup:\n")[1] ?? "").split("\n").find(l => new RegExp(`›\\s${unit}\\s|^ {2}${unit}\\s`).test(l)) ?? ""
const block = (out: string, name: string): string => {
  const lines = out.split("\n")
  const at = lines.findIndex(l => l.startsWith(`${name} — `))
  if (at === -1) return ""
  const rest = lines.slice(at + 1)
  const end = rest.findIndex(l => !l.startsWith("  "))
  return [lines[at], ...rest.slice(0, end === -1 ? rest.length : end)].join("\n")
}
const listed = (root: string, env: Record<string, string> = {}) => {
  const r = run(root, ["list", "env-setup-items", "--json"], env)
  assert.equal(r.code, 0, r.stderr)
  return { by: Object.fromEntries(JSON.parse(r.stdout).map(x => [x.id.split("/").pop(), x])), ms: r.ms }
}
const setupRun = (root: string, id: string, env: Record<string, string> = {}) => {
  const r = run(root, ["next", `env-setup-items/${id}`, "--json"], env)
  assert.equal(r.code, 0, r.stderr)
  return { cmd: JSON.parse(r.stdout).commands.find(c => c.name === "setup/run"), ms: r.ms }
}

const EVIDENCE = '{ at: "2026-01-01T00:00:00.000Z" }'

test("cr-dt-011 ts1 hang: a unit whose inspect hangs costs each read one bounded wait; its item reads no evidence, never ready from the late answer", () => {
  const root = tmpWorkspace()
  // ts1-hangs blocks for 20 s, then answers ready; each inspect start is logged to TS1_INSPECT_LOG
  const pkg = install(
    root,
    "@synthetic/ts1-slow",
    `import fs from "node:fs"
export const apiVersion = 1
const started = id => { if (process.env.TS1_INSPECT_LOG) fs.appendFileSync(process.env.TS1_INSPECT_LOG, id + "\\n") }
const hangs = () => { started("ts1-hangs"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000)
  return { checks: [{ id: "ts1-hangs.x", status: "ready", title: "hangs", detail: "late", evidence: ${EVIDENCE} }] } }
const ok = () => ({ checks: [{ id: "ts1-ok.x", status: "ready", title: "ok", detail: "fine", evidence: ${EVIDENCE} }] })
const unit = (id, inspect) => ({ id, version: 1, inputs: [], inspect, plan: () => ({}) })
export default () => ({ setup: [unit("ts1-hangs", hangs), unit("ts1-ok", ok)] })
`
  )
  writeItem(pkg, "hangs-item", { name: "Hangs item", kind: "cache", check: "ts1-hangs.x", unit: "ts1-hangs" })
  writeItem(pkg, "ok-item", { name: "Ok item", kind: "cache", check: "ts1-ok.x", unit: "ts1-ok" })
  compiled(root)
  const BOUND = 12_000 // well under the 20 s hang: the read never waits for the late answer
  const log = (verb: string) => path.join(scratch, `${path.basename(root)}-${verb}.log`)
  const startsIn = (verb: string) =>
    (readFile(path.dirname(log(verb)), path.basename(log(verb))) ?? "").split("\n").filter(l => l === "ts1-hangs")
      .length

  const l = listed(root, { TS1_INSPECT_LOG: log("list") })
  assert.ok(l.ms < BOUND, `dt list took ${l.ms} ms`)
  assert.equal(l.by["hangs-item"].state, "no-evidence", JSON.stringify(l.by["hangs-item"]))
  assert.match(l.by["hangs-item"].detail, /unit ts1-hangs did not answer within \d+ s/)
  assert.equal(l.by["ok-item"].state, "ready", "a hung unit degrades only its own items")
  assert.equal(startsIn("list"), 1, "one inspect of the hung unit per read")

  const s = setupStatusOf(root, { TS1_INSPECT_LOG: log("setupStatus") })
  assert.ok(s.ms < BOUND, `setupStatus took ${s.ms} ms`)
  assert.equal(startsIn("setupStatus"), 1, "setupStatus waits on the hung unit once, not once per reader")
  const item = s.out.items.find(i => i.id.endsWith("/hangs-item"))
  assert.equal(item.state, "no-evidence", JSON.stringify(item))
  assert.match(item.detail, /unit ts1-hangs did not answer/)
  assert.notEqual(s.out.lines.find(x => x.unit === "ts1-hangs").state, "ready")
  assert.equal(s.out.items.find(i => i.id.endsWith("/ok-item")).state, "ready")

  const st = run(root, ["status"], { TS1_INSPECT_LOG: log("status") })
  assert.ok(st.ms < BOUND, `dt status took ${st.ms} ms`)
  assert.match(setupLine(st.stdout, "ts1-hangs"), /blocked\s+inspect — did not answer within \d+ s/, st.stdout)
  assert.match(setupLine(st.stdout, "ts1-ok"), /ready/)

  const d = run(root, ["doctor"], { TS1_INSPECT_LOG: log("doctor") })
  assert.ok(d.ms < BOUND, `dt doctor took ${d.ms} ms`)
  assert.match(block(d.stdout, "ts1-hangs"), /^ts1-hangs — UNAVAILABLE/, d.stdout)
  assert.match(block(d.stdout, "ts1-hangs"), /⚠ Hangs item {2}no evidence — unit ts1-hangs did not answer/)
  assert.doesNotMatch(d.stdout, /late/, "the late answer is never read")
  assert.match(block(d.stdout, "ts1-ok"), /^ts1-ok — READY/)

  const n = setupRun(root, "ts1-slow/hangs-item", { TS1_INSPECT_LOG: log("next") })
  assert.ok(n.ms < BOUND, `dt next took ${n.ms} ms`)
  assert.deepEqual(n.cmd.done, [], "/setup:run is not done on an item whose unit did not answer")
  for (const verb of ["status", "doctor", "next"]) assert.equal(startsIn(verb), 1, `${verb}: one inspect`)
})

test("cr-dt-011 ts1 dup: an inspect that reports one check id twice, ready then blocked, reads blocked in every verb", () => {
  const root = tmpWorkspace()
  const pkg = install(
    root,
    "@synthetic/ts1-twice",
    `export const apiVersion = 1
const dup = () => ({ checks: [
  { id: "ts1-dup.x", status: "ready", title: "dup", detail: "first", evidence: ${EVIDENCE} },
  { id: "ts1-dup.x", status: "blocked", title: "dup", detail: "second" },
] })
export default () => ({ setup: [{ id: "ts1-dup", version: 1, inputs: [], inspect: dup, plan: () => ({}) }] })
`
  )
  writeItem(pkg, "dup-item", { name: "Dup item", kind: "cache", check: "ts1-dup.x" })
  compiled(root)

  const l = listed(root).by["dup-item"]
  assert.equal(l.state, "blocked", JSON.stringify(l))
  assert.equal(l.detail, "second")
  const s = setupStatusOf(root)
  assert.equal(s.out.items.find(i => i.id.endsWith("/dup-item")).state, "blocked")
  const line = s.out.lines.find(x => x.unit === "ts1-dup")
  assert.equal(line.state, "blocked")
  assert.deepEqual(
    line.checks.filter(c => c.id === "ts1-dup.x").map(c => c.status),
    ["blocked"],
    "one check id, one row"
  )
  const n = setupRun(root, "ts1-twice/dup-item").cmd
  assert.deepEqual(n.done, [], "never done, as on a ready item")
  assert.deepEqual(n.eligible, ["ts1-twice/dup-item"])
  assert.match(setupLine(run(root, ["status"]).stdout, "ts1-dup"), /blocked\s+dup — second/)
  const d = block(run(root, ["doctor"]).stdout, "ts1-dup")
  assert.match(d, /^ts1-dup — UNAVAILABLE/, d)
  assert.deepEqual(
    d.split("\n").filter(r => /\sdup {2}/.test(r)),
    ["  ✖ dup  second"],
    "one row for the id, in its worse state"
  )
})

test("cr-dt-011 ts1 secret path: a secret-path key's value is in no read and no refusal, whether it names nothing, a folder or an open file", () => {
  const root = tmpWorkspace()
  writeItem(path.join(root, "modules", "default"), "ts1-token", {
    name: "Synthetic token",
    kind: "env-var",
    env: "TS1_TOKEN",
    input: "secret-path",
    secret: true,
  })
  compiled(root)
  const SENTINEL = "ts1sentinel-4b1d9e70"
  const reads = (env: Record<string, string>) => {
    const outs: [string, string][] = []
    for (const args of [
      ["status"],
      ["status", "--json"],
      ["doctor"],
      ["doctor", "--json"],
      ["list", "env-setup-items", "--json"],
      ["get", "env-setup-items/default/ts1-token", "--json"],
    ]) {
      const r = run(root, args, env)
      outs.push([`dt ${args.join(" ")}`, r.stdout + r.stderr])
    }
    outs.push(["setupStatus", setupStatusOf(root, env).text])
    return outs
  }
  const leaks = (outs: [string, string][]) => outs.filter(([, text]) => text.includes(SENTINEL)).map(([v]) => v)

  // a token pasted where a path belongs: it names no file
  const missing = reads({ TS1_TOKEN: SENTINEL })
  assert.deepEqual(leaks(missing), [])
  assert.match(missing.find(([v]) => v === "dt doctor")[1], /TS1_TOKEN names no file/)
  // a folder, and a file other users can read, each named by a path that carries the sentinel
  const dir = path.join(scratch, `${SENTINEL}-dir`)
  fs.mkdirSync(dir, { recursive: true })
  const open = path.join(scratch, `${SENTINEL}-file`)
  fs.writeFileSync(open, "synthetic", { mode: 0o644 })
  fs.chmodSync(open, 0o644)
  const folder = reads({ TS1_TOKEN: dir })
  assert.deepEqual(leaks(folder), [])
  assert.match(folder.find(([v]) => v === "dt doctor")[1], /TS1_TOKEN does not name a file/)
  if (process.platform !== "win32") {
    const readable = reads({ TS1_TOKEN: open })
    assert.deepEqual(leaks(readable), [])
    assert.match(readable.find(([v]) => v === "dt doctor")[1], /the file TS1_TOKEN names is readable by other users/)
  }

  // the value given on the command line is refused without being echoed, and nothing is written
  for (const args of [
    ["setup", "default", "--item", "ts1-token", "--input", `TS1_TOKEN=${SENTINEL}`],
    ["setup", "default", "--input", `TS1_TOKEN=${SENTINEL}`, "--json"],
  ]) {
    const r = run(root, args)
    assert.notEqual(r.code, 0, r.stdout + r.stderr)
    assert.ok(!(r.stdout + r.stderr).includes(SENTINEL), `${args.join(" ")} printed the value:\n${r.stdout}${r.stderr}`)
    assert.match(r.stdout + r.stderr, /TS1_TOKEN names no file/)
  }
  assert.ok(!(readFile(root, ".env") ?? "").includes(SENTINEL))
})

test("cr-dt-011 ts1 item unit: --item naming another unit's item applies nothing and names the unit it belongs to, with its command", () => {
  const root = tmpWorkspace()
  writeItem(writeModule(root, "ts1-alpha"), "alpha-key", { name: "Alpha key", kind: "env-var", env: "TS1_ALPHA" })
  writeItem(writeModule(root, "ts1-beta"), "beta-key", { name: "Beta key", kind: "env-var", env: "TS1_BETA" })
  compiled(root)
  const r = run(root, ["setup", "ts1-alpha", "--item", "beta-key", "--input", "TS1_BETA=synthetic"])
  assert.equal(r.code, 2, r.stdout + r.stderr)
  assert.match(r.stderr, /unit ts1-alpha has no item beta-key — its items: alpha-key/)
  assert.match(r.stderr, /beta-key is an item of unit ts1-beta: dt setup ts1-beta --item beta-key/)
  assert.equal(readFile(root, ".env") ?? "", "", "nothing was applied")
  // a name no unit has keeps the plain refusal
  const none = run(root, ["setup", "ts1-alpha", "--item", "nope"])
  assert.equal(none.code, 2)
  assert.match(none.stderr, /unit ts1-alpha has no item nope — its items: alpha-key\n?$/)
})

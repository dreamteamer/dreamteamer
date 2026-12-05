// A setup item's state is filled by a read that asks for it (cr-dt-011, ESI D3): dt get, dt list and the
// resolver behind dt next fill `module`, `state`, `detail`, `verified` and `next` from one snapshot of
// this machine; nothing stores them, so no tracked file or commit records a state, a fresh clone reads
// its own machine, the reads make no network call and write no file, and check, compile and fmt never
// run a unit's inspect. The synthetic package: test/fixtures/setup-items-five-kinds.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, installFixture, ENGINE_ROOT, git, readFile, treeHash } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"
import { openWorkspace } from "../../src/api.ts"
import { Store } from "../../src/store/Store.ts"
import { withComputed } from "../../src/setup/items/snapshot.ts"

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dt-items-read-"))

// loaded before the engine: every way out to the network throws, and is logged outside the workspace
const DENY = path.join(scratch, "deny-network.mjs")
fs.writeFileSync(
  DENY,
  `import fs from "node:fs"; import net from "node:net"; import dns from "node:dns"; import http from "node:http"; import https from "node:https"
const log = what => { fs.appendFileSync(process.env.DENY_LOG, what + "\\n"); throw new Error("network denied: " + what) }
net.Socket.prototype.connect = function () { log("net.connect") }
net.connect = net.createConnection = () => log("net.connect")
dns.lookup = () => log("dns.lookup"); dns.promises.lookup = async () => log("dns.lookup")
http.request = http.get = () => log("http.request"); https.request = https.get = () => log("https.request")
globalThis.fetch = async () => log("fetch")
`
)

const run = (root: string, args: string[], env: Record<string, string> = {}, cwd = root) => {
  const home = path.join(root, ".home")
  fs.mkdirSync(home, { recursive: true })
  const r = spawnSync(process.execPath, ["--import", DENY, BIN, ...args], {
    cwd,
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
      DENY_LOG: path.join(scratch, "denied.log"),
      ...env,
    },
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }
}

const fiveKinds = () => {
  const f = workspace({ compile: false })
  installFixture(f.root, "setup-items-five-kinds")
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stderr + c.stdout)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: five kinds"])
  return f
}
const states = (root: string, env: Record<string, string> = {}): Record<string, string> => {
  const r = run(root, ["list", "env-setup-items", "--json"], env)
  assert.equal(r.code, 0, r.stderr)
  return Object.fromEntries(JSON.parse(r.stdout).map(x => [x.id.split("/").pop(), x.state]))
}
/** A folder holding an executable the tool item names, for a PATH that has it. */
const toolOnPath = (): string => {
  const bin = fs.mkdtempSync(path.join(scratch, "bin-"))
  fs.writeFileSync(path.join(bin, "five-tool-synthetic-absent"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  return `${bin}${path.delimiter}${process.env.PATH}`
}

test("cr-dt-011 line 9: dt next reads a binding gated on state: done on a ready item, available on a missing one, nothing written", () => {
  const f = fiveKinds()
  const mod = path.join(f.root, "modules", "default")
  fs.mkdirSync(path.join(mod, "commands"), { recursive: true })
  fs.mkdirSync(path.join(mod, "command-bindings"), { recursive: true })
  fs.writeFileSync(
    path.join(mod, "commands", "fix-item.command.md"),
    "---\nname: fix-item\ndescription: Set up one item.\n---\nSet it up.\n"
  )
  fs.writeFileSync(
    path.join(mod, "command-bindings", "fix-item--env-setup-items.command-binding.yaml"),
    dump({
      command: "commands/fix-item",
      collection: "collections/env-setup-items",
      scope: "record",
      available_when: { state: { _in: ["missing", "configured", "unverified", "blocked"] } },
      done_when: { state: { _eq: "ready" } },
    })
  )
  assert.equal(run(f.root, ["compile"]).code, 0)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: a binding on state"])
  const env = { FIVE_KEY: "set" }
  const before = treeHash(f.root)
  const read = (id: string) => {
    const r = run(f.root, ["next", `env-setup-items/five-kinds/${id}`, "--json"], env)
    assert.equal(r.code, 0, r.stderr)
    return JSON.parse(r.stdout).commands.find(c => c.name === "fix-item")
  }
  const ready = read("five-key")
  assert.deepEqual(ready.done, ["five-kinds/five-key"])
  assert.deepEqual(ready.eligible, [])
  const missing = read("five-home")
  assert.deepEqual(missing.eligible, ["five-kinds/five-home"])
  assert.deepEqual(missing.done, [])
  // the engine's own commands: /setup:run per record, gated on state; /setup:doctor and /setup:status per collection
  const engine = (id: string) =>
    JSON.parse(run(f.root, ["next", `env-setup-items/five-kinds/${id}`, "--json"], env).stdout).commands
  const names = engine("five-key").map(c => c.name)
  for (const n of ["setup/run", "setup/doctor", "setup/status"]) assert.ok(names.includes(n), `${n} in ${names}`)
  const runOn = (id: string) => engine(id).find(c => c.name === "setup/run")
  assert.deepEqual(runOn("five-key").done, ["five-kinds/five-key"], "/setup:run is done on a ready item")
  assert.deepEqual(runOn("five-home").eligible, ["five-kinds/five-home"], "and available on a missing one")
  assert.equal(engine("five-home").find(c => c.name === "setup/doctor").scope, "collection")
  assert.match(
    run(f.root, ["next", "env-setup-items/five-kinds/five-home"], env).stdout,
    /setup\/run {2}\[record\] {2}1\/1 eligible/
  )
  assert.equal(treeHash(f.root), before, "no file changed between the reads")
})

test("cr-dt-011 line 3: from missing to ready nothing tracked records a state; a fresh clone with no .env reads its own machine", () => {
  const f = fiveKinds()
  const PATH = toolOnPath()
  assert.deepEqual(states(f.root, { PATH }), {
    "five-access": "declared",
    "five-home": "missing",
    "five-key": "missing",
    "five-model": "missing",
    "five-tool": "ready",
  })
  const head = git(f.root, ["rev-parse", "HEAD"])
  const paths = () =>
    git(f.root, ["status", "--porcelain", "--ignored"])
      .split("\n")
      .filter(Boolean)
      .map(l => l.slice(3))
  const was = new Set(paths())
  const s = run(
    f.root,
    [
      "setup",
      "five",
      "--input",
      "FIVE_KEY=synthetic",
      "--input",
      "FIVE_HOME=cache",
      "--allow",
      "download",
      "--allow",
      "machine",
    ],
    { PATH }
  )
  assert.equal(s.code, 0, s.stderr + s.stdout)
  const after = states(f.root, { PATH })
  assert.deepEqual([after["five-key"], after["five-home"], after["five-model"]], ["ready", "ready", "ready"])
  // no commit, and the only paths changed are the actions' own: .env and the cache folder
  assert.equal(git(f.root, ["rev-parse", "HEAD"]), head, "no commit records a state")
  const changed = paths().filter(p => !was.has(p))
  assert.deepEqual(changed.sort(), [".env", "cache/"], changed.join("\n"))
  for (const file of git(f.root, ["ls-files"])
    .split("\n")
    .filter(p => p.includes("env-setup-item")))
    assert.doesNotMatch(readFile(f.root, file) ?? "", /^(state|detail|verified|next|module):/m, file)

  // a fresh clone, with its packages installed and no .env: keys and paths missing, tool and cache as this machine holds
  const clone = fs.mkdtempSync(path.join(scratch, "clone-"))
  fs.rmSync(clone, { recursive: true })
  git(path.dirname(clone), ["clone", "-q", f.root, clone])
  fs.cpSync(path.join(f.root, "node_modules"), path.join(clone, "node_modules"), {
    recursive: true,
    verbatimSymlinks: true,
  })
  if (!fs.existsSync(path.join(clone, ".dreamteamer"))) assert.equal(run(clone, ["compile"]).code, 0)
  const fresh = states(clone, { PATH })
  assert.deepEqual([fresh["five-key"], fresh["five-home"], fresh["five-tool"]], ["missing", "missing", "ready"])
  assert.equal(fresh["five-model"], "missing", "no FIVE_HOME here: no cache")
  // the cache this machine holds, named by the environment, reads ready in the clone too
  assert.equal(states(clone, { PATH, FIVE_HOME: path.join(f.root, "cache") })["five-model"], "ready")
})

test("cr-dt-011 line 5: dt status, doctor, list, get and next on setup items make no network call and write no file", () => {
  const f = fiveKinds()
  const log = path.join(scratch, "denied.log")
  fs.rmSync(log, { force: true })
  const before = treeHash(f.root)
  for (const args of [
    ["status"],
    ["doctor"],
    ["list", "env-setup-items"],
    ["list", "env-setup-items", "--json"],
    ["get", "env-setup-items/five-kinds/five-key", "--json"],
    ["next", "env-setup-items/five-kinds/five-key", "--json"],
  ]) {
    const r = run(f.root, args)
    assert.equal(r.code, 0, `dt ${args.join(" ")}: ${r.stderr}`)
    assert.equal(treeHash(f.root), before, `dt ${args.join(" ")} wrote nothing`)
  }
  assert.equal(readFile(path.dirname(log), path.basename(log)) ?? "", "", "no network call was attempted")
  // the denial is real: a fetch under it throws and is logged
  const probe = spawnSync(
    process.execPath,
    ["--import", DENY, "-e", "fetch('https://example.invalid').catch(() => {})"],
    {
      env: { ...process.env, DENY_LOG: log },
    }
  )
  assert.equal(probe.status, 0)
  assert.match(readFile(path.dirname(log), path.basename(log)) ?? "", /fetch/)
  const got = JSON.parse(run(f.root, ["get", "env-setup-items/five-kinds/five-key", "--json"]).stdout)
  assert.equal(got.state, "missing")
  assert.equal(got.module, "@synthetic/five-kinds")
  assert.equal(got.next, "dt setup five --item five-key --input FIVE_KEY=<value>")
})

test("cr-dt-011 check no inspect: check, compile and fmt never run a unit's inspect; dt set on an item's source stores no computed field", () => {
  const f = fiveKinds()
  const spy = path.join(scratch, "inspect.log")
  fs.rmSync(spy, { force: true })
  const env = { FIVE_INSPECT_LOG: spy }
  for (const args of [["check"], ["compile"], ["fmt"]]) {
    const r = run(f.root, args, env)
    assert.equal(r.code, 0, `dt ${args.join(" ")}: ${r.stderr}${r.stdout}`)
    assert.doesNotMatch(r.stdout + r.stderr, /unknown field/i, `dt ${args.join(" ")}`)
  }
  assert.equal(readFile(scratch, "inspect.log") ?? "", "", "no inspect ran")
  // the spy is live: a read that asks for state runs it
  assert.equal(run(f.root, ["list", "env-setup-items"], env).code, 0)
  assert.match(readFile(scratch, "inspect.log") ?? "", /^list$/m)
  // a write on an item's source (one the workspace holds; an installed package's is refused) never
  // stores what a read computed
  const own = path.join(f.root, "modules", "default", "env-setup-items")
  fs.mkdirSync(own, { recursive: true })
  fs.writeFileSync(
    path.join(own, "own-key.env-setup-item.yaml"),
    dump({ name: "Own key", kind: "env-var", env: "OWN_KEY" })
  )
  assert.equal(run(f.root, ["compile"], env).code, 0)
  assert.equal(run(f.root, ["list", "env-setup-items", "--json"], env).code, 0)
  const r = run(f.root, ["set", "env-setup-items/default/own-key", "description=The workspace's own key"], env)
  assert.equal(r.code, 0, r.stderr + r.stdout)
  const source = fs.readFileSync(path.join(own, "own-key.env-setup-item.yaml"), "utf8")
  assert.match(source, /description: The workspace's own key/)
  assert.doesNotMatch(source, /^(state|detail|verified|next|module):/m, source)
  const shipped = path.join(
    f.root,
    "node_modules",
    "@synthetic",
    "five-kinds",
    "env-setup-items",
    "five-key.env-setup-item.yaml"
  )
  assert.notEqual(run(f.root, ["set", "env-setup-items/five-kinds/five-key", "description=x"], env).code, 0)
  assert.doesNotMatch(fs.readFileSync(shipped, "utf8"), /^(state|detail|verified|next|module):/m)
})

test("cr-dt-011 cr1 read flag: with the reader installed, store.read and readAll without { computed: true } return no computed field", async () => {
  const f = fiveKinds()
  const ws = await openWorkspace(f.root)
  const store = new Store(ws)
  withComputed(store, ws)
  const VIRTUAL = ["module", "state", "detail", "verified", "next"]
  const id = "five-kinds/five-key"
  const plain = store.read("env-setup-items", id).fields
  for (const k of VIRTUAL) assert.equal(k in plain, false, `read without the flag has no ${k}`)
  const all = [...store.readAll("env-setup-items")]
  assert.ok(all.length >= 5, "the fixture's items are read")
  for (const r of all)
    for (const k of VIRTUAL) assert.equal(k in r.fields, false, `readAll without the flag: ${r.id} has no ${k}`)
  // the reader is live: the same store, asked, fills them
  const asked = store.read("env-setup-items", id, { computed: true }).fields
  assert.equal(asked.state, "missing")
  assert.equal(asked.module, "@synthetic/five-kinds")
  assert.ok([...store.readAll("env-setup-items", { computed: true })].every(r => typeof r.fields.state === "string"))
})

test("cr-dt-011 setupStatus offline: setupStatus makes no network call, writes no file, and reads the states dt list reads", () => {
  const f = fiveKinds()
  const log = path.join(scratch, "denied.log")
  fs.rmSync(log, { force: true })
  const before = treeHash(f.root)
  const api = path.join(ENGINE_ROOT, "dist", "api.js")
  const r = spawnSync(
    process.execPath,
    [
      "--import",
      DENY,
      "--input-type=module",
      "-e",
      `const api = await import(${JSON.stringify(api)}); const ws = await api.openWorkspace(process.cwd()); process.stdout.write(JSON.stringify(api.setupStatus(ws)))`,
    ],
    {
      cwd: f.root,
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: path.join(f.root, ".home"), DENY_LOG: log },
    }
  )
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.equal(treeHash(f.root), before, "setupStatus wrote nothing")
  assert.equal(readFile(scratch, "denied.log") ?? "", "", "no network call was attempted")
  assert.ok(!Number.isNaN(Date.parse(out.takenAt)))
  assert.ok(
    out.lines.some(l => l.unit === "five"),
    "the status lines are dt status's"
  )
  const listed = JSON.parse(run(f.root, ["list", "env-setup-items", "--json"], { PATH: process.env.PATH ?? "" }).stdout)
  assert.deepEqual(
    Object.fromEntries(out.items.map(i => [i.id, i.state])),
    Object.fromEntries(listed.map(i => [i.id, i.state]))
  )
  const model = out.items.find(i => i.id === "five-kinds/five-model")
  assert.equal(model.download.licence, "MIT")
  const access = out.items.find(i => i.id === "five-kinds/five-access")
  assert.equal(access.performer, "owner")
  assert.match(
    access.instruction,
    /^System Settings › Privacy & Security › Full Disk Access: switch on FiveHelper, and no other program\./
  )
  for (const i of out.items)
    assert.deepEqual(Object.keys(i).sort(), [
      "detail",
      "download",
      "evidence",
      "id",
      "instruction",
      "kind",
      "module",
      "needed",
      "performer",
      "state",
    ])
})

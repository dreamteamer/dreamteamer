// The synthetic package test/fixtures/setup-items-five-kinds (one setup item of each kind, a cache that
// builds a helper and the helper's permission) is driven with no engine edit, and the engine's own diff
// names no module or unit id (cr-dt-011 line 4). No check detail prints a value an item probes, secret or
// not, in any read (ESI D5, revised on "never print values").
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, installFixture, ENGINE_ROOT, git } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dt-items-fixture-"))

const run = (root: string, args: string[], env: Record<string, string> = {}) => {
  const home = path.join(root, ".home")
  fs.mkdirSync(home, { recursive: true })
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    killSignal: "SIGKILL",
    env: { PATH: process.env.PATH ?? "", HOME: home, ...env },
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }
}

const fiveKinds = () => {
  const f = workspace({ compile: false })
  installFixture(f.root, "setup-items-five-kinds")
  return f
}

test("cr-dt-011 line 4: the five-kinds fixture reads a state per item with no engine edit, and the engine's diff names no module or unit id", () => {
  const f = fiveKinds()
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stderr + c.stdout)
  const listed = JSON.parse(run(f.root, ["list", "env-setup-items", "--json"]).stdout)
  const kinds = Object.fromEntries(listed.map(i => [i.kind, i.state]))
  assert.deepEqual(Object.keys(kinds).sort(), ["cache", "env-var", "path", "permission", "tool"])
  const STATES = [
    "ready",
    "configured",
    "unverified",
    "missing",
    "blocked",
    "no-evidence",
    "declared",
    "not-needed-here",
  ]
  for (const i of listed) assert.ok(STATES.includes(i.state), `${i.id} reads a state: ${i.state}`)

  // the engine's added lines outside test/ name no module or unit id, and none of the fixture's names
  const NAMED =
    /@synthetic\/|five-kinds|five-(key|home|tool|model|access)|FiveHelper|['"`]five['"`]|connectors-(macos|google-workspace|linkedin)|@dreamteamer\/(recordings|meetings|google-workspace)|['"`](recordings|meetings|macos-voice-memos)['"`]/
  // the files this change adds, whole — readable in any checkout, a shallow one included
  const own = [
    "collections/env-setup-items.collection.yaml",
    "src/compile/lib/setupItemErrors.ts",
    ...["assemble", "evaluate", "itemScope", "probe", "setupStatus", "snapshot", "types"].map(
      n => `src/setup/items/${n}.ts`
    ),
    ...["run", "doctor", "status"].map(n => `commands/setup/${n}.command.md`),
    ...["run", "doctor", "status"].map(n => `command-bindings/setup-${n}--env-setup-items.command-binding.yaml`),
  ]
  const lines = own.flatMap(p => fs.readFileSync(path.join(ENGINE_ROOT, p), "utf8").split("\n"))
  // and every line the change adds since its base, when the base is in this clone (CI checks out one commit)
  const base = spawnSync("git", ["rev-parse", "--verify", "-q", "v0.56.0^{commit}"], {
    cwd: ENGINE_ROOT,
    encoding: "utf8",
  }).stdout.trim()
  if (base) {
    const diff = git(ENGINE_ROOT, ["diff", "--unified=0", base, "--", ".", ":(exclude)test/"])
    const added = diff.split("\n").filter(l => l.startsWith("+") && !l.startsWith("+++"))
    assert.ok(added.length >= 300, `the scan reads the change itself (${added.length} added lines)`)
    assert.ok(
      added.some(l => l.includes("evaluateItems")),
      "the diff holds this change"
    )
    lines.push(...added)
  }
  assert.ok(lines.length >= 300, "the scan has input")
  assert.deepEqual(
    lines.filter(l => NAMED.test(l)),
    [],
    "no module or unit id in the engine's added lines"
  )
})

test("cr-dt-011 d5: no value in any check detail — status, doctor, list, get, their --json, or setupStatus", () => {
  const f = fiveKinds()
  // two non-secret keys of the workspace's own module, one set inside its values and one outside
  const own = path.join(f.root, "modules", "default", "env-setup-items")
  fs.mkdirSync(own, { recursive: true })
  fs.writeFileSync(
    path.join(own, "d5-mode.env-setup-item.yaml"),
    dump({ name: "D5 mode", kind: "env-var", env: "D5_MODE", values: ["inside-allowed-one", "inside-allowed-two"] })
  )
  fs.writeFileSync(
    path.join(own, "d5-tier.env-setup-item.yaml"),
    dump({ name: "D5 tier", kind: "env-var", env: "D5_TIER", values: ["low", "high"] })
  )
  const home = path.join(f.root, "d5-path-value-token")
  fs.mkdirSync(home)
  const INSIDE = "inside-allowed-one"
  const OUTSIDE = "d5-outside-value-token"
  const SECRET = "d5-secret-value-token"
  fs.writeFileSync(
    path.join(f.root, ".env"),
    `D5_MODE=${INSIDE}\nD5_TIER=${OUTSIDE}\nFIVE_KEY=${SECRET}\nFIVE_HOME=${home}\n`
  )
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stderr + c.stdout)

  const ids = JSON.parse(run(f.root, ["list", "env-setup-items", "--json"]).stdout).map(i => i.id)
  assert.equal(ids.length, 7, ids.join(", "))
  const reads: [string, string][] = []
  for (const args of [
    ["status"],
    ["doctor"],
    ["doctor", "--json"],
    ["list", "env-setup-items"],
    ["list", "env-setup-items", "--json"],
    ...ids.flatMap(id => [
      ["get", `env-setup-items/${id}`],
      ["get", `env-setup-items/${id}`, "--json"],
    ]),
  ]) {
    const r = run(f.root, args)
    assert.equal(r.code, 0, `dt ${args.join(" ")}: ${r.stderr}`)
    reads.push([`dt ${args.join(" ")}`, r.stdout + r.stderr])
  }
  const api = path.join(ENGINE_ROOT, "dist", "api.js")
  const s = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const api = await import(${JSON.stringify(api)}); const ws = await api.openWorkspace(process.cwd()); process.stdout.write(JSON.stringify(api.setupStatus(ws)))`,
    ],
    { cwd: f.root, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: path.join(f.root, ".home") } }
  )
  assert.equal(s.status, 0, s.stderr)
  reads.push(["setupStatus", s.stdout])

  // a value outside `values`, a secret and a path: in no output at all
  for (const [what, out] of reads)
    for (const value of [OUTSIDE, SECRET, home, "d5-path-value-token"])
      assert.ok(!out.includes(value), `${what} prints a value (${value}):\n${out}`)
  // a value inside `values` is the item's own declared text, so it may show in that list — never in a detail
  for (const [what, out] of reads) assert.doesNotMatch(out, /set to /, what)
  const status = JSON.parse(s.stdout)
  const detail = (id: string) => status.items.find(i => i.id === id).detail
  for (const i of status.items) assert.ok(!i.detail.includes(INSIDE), `${i.id}: ${i.detail}`)
  for (const [what, out] of reads.filter(([w]) => /^dt (status|doctor)/.test(w)))
    assert.ok(!out.includes(INSIDE), `${what} prints a value inside values:\n${out}`)
  for (const i of JSON.parse(reads.find(([w]) => w === "dt list env-setup-items --json")[1]))
    assert.ok(!String(i.detail).includes(INSIDE), `${i.id}: ${i.detail}`)
  assert.equal(detail("default/d5-mode"), "set")
  assert.equal(detail("default/d5-tier"), "not one of the allowed values")
  assert.equal(detail("five-kinds/five-key"), "set")
  assert.equal(detail("five-kinds/five-home"), "exists")
  assert.equal(status.items.find(i => i.id === "default/d5-tier").state, "blocked")
  assert.equal(status.items.find(i => i.id === "default/d5-mode").state, "ready")
})

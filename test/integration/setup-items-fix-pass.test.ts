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

const compiled = (root: string) => {
  const c = run(root, ["compile"])
  assert.equal(c.code, 0, c.stderr + c.stdout)
  git(root, ["add", "-A"])
  git(root, ["commit", "-qm", "fixture"])
}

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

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

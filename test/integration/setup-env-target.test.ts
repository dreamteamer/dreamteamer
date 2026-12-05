// cr-dt-012 Task 5: dt setup and dt install write the workspace .env through the one resolver — from a
// linked worktree through its link to the primary's .env, the link kept a link; a link elsewhere is
// refused. They never write the user file, and --json carries no fingerprint of either file.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  linkedWorktree,
  offlineFixture,
  probeFixture,
  run,
  withHome,
  writeUserFile,
  freshHome,
} from "./cr-dt-012-lib.ts"
import { readFile } from "../helpers/ws.ts"
import { buildRegistry } from "../fixtures/registry/build.ts"
import { EnvRefusal, setEnv } from "../../src/setup/lib/env-write.ts"

test("cr-dt-012 l08-worktree-link-write: from a linked worktree, setEnv and dt setup write the primary's .env, and the link stays a link", () => {
  const fx = probeFixture()
  fs.writeFileSync(path.join(fx.root, ".env"), "OTHER_KEY=kept\n")
  const wt = linkedWorktree(fx)
  const r = withHome(fx.home, () => setEnv(wt.ws, "PROBE_LABEL", "from-setenv", { layer: "workspace" }))
  assert.equal(r.layer, "workspace")
  assert.match(readFile(fx.root, ".env"), /^PROBE_LABEL=from-setenv$/m)
  assert.ok(fs.lstatSync(path.join(wt.root, ".env")).isSymbolicLink(), "the link stays a link")
  const s = run(wt, ["setup", "probe", "--input", "label=from-setup"])
  assert.ok([0, 3].includes(s.code), s.out)
  assert.match(s.out, /wrote \.env/)
  assert.match(readFile(fx.root, ".env"), /^PROBE_LABEL=from-setup$/m)
  assert.match(readFile(fx.root, ".env"), /^OTHER_KEY=kept$/m)
  assert.ok(fs.lstatSync(path.join(wt.root, ".env")).isSymbolicLink(), "the link stays a link")
})

test("cr-dt-012 l08-worktree-link-write: a worktree .env linked anywhere but the primary's is refused, and nothing is written", () => {
  const fx = probeFixture()
  fs.writeFileSync(path.join(fx.root, ".env"), "OTHER_KEY=kept\n")
  const foreign = path.join(freshHome(), "foreign.env")
  fs.writeFileSync(foreign, "FOREIGN=1\n")
  const wt = linkedWorktree(fx, foreign)
  assert.throws(
    () => withHome(fx.home, () => setEnv(wt.ws, "PROBE_LABEL", "nope", { layer: "workspace" })),
    (e: unknown) => e instanceof EnvRefusal && e.code === "symlink" && /\.env is a symlink/.test(e.message)
  )
  const s = run(wt, ["setup", "probe", "--input", "label=nope"])
  assert.doesNotMatch(s.out, /wrote \.env/, s.out)
  assert.equal(fs.readFileSync(foreign, "utf8"), "FOREIGN=1\n")
  assert.equal(readFile(fx.root, ".env"), "OTHER_KEY=kept\n")
})

test("cr-dt-012 l19-setup-never-writes-user-file: dt setup and dt install write only .env; --json shows no digest", () => {
  const fx = probeFixture()
  writeUserFile(fx.home, "PROBE_LABEL=in-the-user-file\n")
  const past = new Date(Date.now() - 3600_000)
  fs.utimesSync(fx.userFile, past, past)
  const bytes = fs.readFileSync(fx.userFile)
  const mtime = fs.statSync(fx.userFile).mtimeMs
  const s = run(fx, ["setup", "probe", "--input", "label=from-setup"])
  assert.ok([0, 3].includes(s.code), s.out)
  assert.match(readFile(fx.root, ".env"), /^PROBE_LABEL=from-setup$/m)
  fs.rmSync(path.join(fx.root, ".env"))
  const j = run(fx, ["setup", "probe", "--input", "label=again", "--json"])
  assert.doesNotMatch(j.stdout, /"expect"/)
  assert.doesNotMatch(j.stdout, /[0-9a-f]{64}/)
  assert.doesNotMatch(j.stdout, /[A-Za-z0-9+/]{43}=/)
  const pending = run(fx, ["setup", "probe", "--json"], { env: { PROBE_HOME: "/tmp/probe-home-synthetic" } })
  assert.doesNotMatch(pending.stdout, /"expect"|sha256:/)
  const off = offlineFixture()
  writeUserFile(off.home, "PROBE_LABEL=in-the-user-file\n")
  fs.utimesSync(off.userFile, past, past)
  const offBytes = fs.readFileSync(off.userFile)
  const offMtime = fs.statSync(off.userFile).mtimeMs
  const i = run(off, [
    "install",
    "@probe/setup",
    "--from",
    buildRegistry(),
    "--input",
    "label=from-install",
    "--no-input",
  ])
  assert.ok([0, 3].includes(i.code), i.out)
  assert.match(readFile(off.root, ".env"), /^PROBE_LABEL=from-install$/m)
  assert.deepEqual(fs.readFileSync(fx.userFile), bytes)
  assert.equal(fs.statSync(fx.userFile).mtimeMs, mtime)
  assert.deepEqual(fs.readFileSync(off.userFile), offBytes)
  assert.equal(fs.statSync(off.userFile).mtimeMs, offMtime)
})

test("cr-dt-012 p-setup-writes-env-when-user-holds: the user file holds the key, and dt setup still writes .env", () => {
  const fx = probeFixture()
  writeUserFile(fx.home, "PROBE_LABEL=in-the-user-file\n")
  const s = run(fx, ["setup", "probe", "--input", "label=workspace-value"])
  assert.ok([0, 3].includes(s.code), s.out)
  assert.match(readFile(fx.root, ".env"), /^PROBE_LABEL=workspace-value$/m)
  assert.equal(fs.readFileSync(fx.userFile, "utf8"), "PROBE_LABEL=in-the-user-file\n")
  // Task 8's half: dt env shows the row as the workspace's, hiding the user file's
  const listed = run(fx, ["env"])
  assert.equal(listed.code, 0, listed.out)
  assert.match(listed.stdout, /^ {2}PROBE_LABEL\s+required\s+set\s+workspace \(hides user\)/m)
})

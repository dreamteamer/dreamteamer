// cr-dt-012 Task 5: one writer. Every refusal names its rule and how to fix it, never the value, and leaves
// the file as it was: the user file tracked, unignored, a symlink or readable by others; a value breaking
// its item's rules; a relative path bound for the user file; a file changed between the plan and the write.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, freshHome, run, userFileOf, withHome, writeUserFile, LAYERS_ITEMS } from "./cr-dt-012-lib.ts"
import { git } from "../helpers/ws.ts"
import { EnvRefusal, setEnv } from "../../src/setup/lib/env-write.ts"

const refusal = (fn: () => unknown): EnvRefusal => {
  try {
    fn()
  } catch (e) {
    assert.ok(e instanceof EnvRefusal, `an EnvRefusal, got ${e}`)
    return e
  }
  assert.fail("expected a refusal")
}

test("cr-dt-012 l10-user-file-exposure-refused: a user file git tracks is refused, naming how to untrack it", () => {
  const fx = envFixture()
  const home = freshHome()
  const file = writeUserFile(home, "LAYERS_KEY=old\n")
  git(home, ["init", "-q"])
  git(home, ["add", "-f", ".config/dreamteamer/env"])
  git(home, ["commit", "-qm", "dotfiles"])
  const before = fs.readFileSync(file)
  const e = refusal(() => withHome(home, () => setEnv(fx.ws, "LAYERS_KEY", "new-value-synthetic", { layer: "user" })))
  assert.equal(e.code, "exposed")
  assert.match(e.message, /tracked by git/)
  assert.match(e.message, /git rm --cached/)
  assert.doesNotMatch(e.message, /new-value-synthetic/)
  assert.deepEqual(fs.readFileSync(file), before)
})

test("cr-dt-012 l10-user-file-exposure-refused: a user file in a repository that does not ignore it is refused, naming the ignore", () => {
  const fx = envFixture()
  const home = freshHome()
  const file = writeUserFile(home, "LAYERS_KEY=old\n")
  git(home, ["init", "-q"])
  const before = fs.readFileSync(file)
  const e = refusal(() => withHome(home, () => setEnv(fx.ws, "LAYERS_KEY", "new-value-synthetic", { layer: "user" })))
  assert.equal(e.code, "exposed")
  assert.match(e.message, /\.gitignore/)
  assert.deepEqual(fs.readFileSync(file), before)
})

test("cr-dt-012 l10-user-file-exposure-refused: a user file that is a symlink is refused, and the file it points at is untouched", () => {
  const fx = envFixture()
  const home = freshHome()
  const real = path.join(home, "dotfiles-env")
  fs.writeFileSync(real, "LAYERS_KEY=old\n", { mode: 0o600 })
  fs.mkdirSync(path.dirname(userFileOf(home)), { recursive: true, mode: 0o700 })
  fs.symlinkSync(real, userFileOf(home))
  const e = refusal(() => withHome(home, () => setEnv(fx.ws, "LAYERS_KEY", "new-value-synthetic", { layer: "user" })))
  assert.equal(e.code, "symlink")
  assert.match(e.message, /the user file is a symlink/)
  assert.equal(fs.readFileSync(real, "utf8"), "LAYERS_KEY=old\n")
  assert.ok(fs.lstatSync(userFileOf(home)).isSymbolicLink())
})

test("cr-dt-012 p-user-file-mode-refused: a user file group or others can read is refused, naming chmod 600", () => {
  const fx = envFixture()
  const home = freshHome()
  const file = writeUserFile(home, "LAYERS_KEY=old\n")
  fs.chmodSync(file, 0o644)
  const e = refusal(() => withHome(home, () => setEnv(fx.ws, "LAYERS_KEY", "new-value-synthetic", { layer: "user" })))
  assert.equal(e.code, "mode")
  assert.match(e.message, /chmod 600/)
  assert.equal(fs.readFileSync(file, "utf8"), "LAYERS_KEY=old\n")
  // dt doctor warns about the same file, naming chmod 600
  const doctor = run(fx, ["doctor", "--json"], { home })
  const env = JSON.parse(doctor.stdout).capabilities.find((c: { name: string }) => c.name === "env")
  const mode = env?.checks.find((c: { label: string }) => c.label === "user file")
  assert.deepEqual([mode?.state, mode?.fix], ["warn", "chmod 600 ~/.config/dreamteamer/env"], doctor.out)
  assert.match(mode.detail, /readable by group or others \(mode 644\)/)
})

test("cr-dt-012 l14-rule-breaking-value-refused: a path inside the workspace for an outside_workspace item, and a value outside values, are refused by rule", () => {
  const fx = envFixture({
    items: { ...LAYERS_ITEMS, "layers-home": { ...LAYERS_ITEMS["layers-home"], outside_workspace: true } },
  })
  const home = freshHome()
  const file = writeUserFile(home, "LAYERS_HOME=/tmp/layers-old-home\nLAYERS_LANG=en\n")
  const before = fs.readFileSync(file)
  const inside = path.join(fx.root, "SENTINEL-inside-dir")
  const a = refusal(() => withHome(home, () => setEnv(fx.ws, "LAYERS_HOME", inside, { layer: "user" })))
  assert.equal(a.code, "rule")
  assert.match(a.message, /LAYERS_HOME lies inside the workspace/)
  assert.doesNotMatch(a.message, /SENTINEL/)
  const b = refusal(() => withHome(home, () => setEnv(fx.ws, "LAYERS_LANG", "SENTINEL-de", { layer: "user" })))
  assert.equal(b.code, "rule")
  assert.match(b.message, /LAYERS_LANG is not one of the allowed values/)
  assert.doesNotMatch(b.message, /SENTINEL/)
  assert.deepEqual(fs.readFileSync(file), before, "the old values stay byte for byte")
})

test("cr-dt-012 p-relative-path-user-file: a relative path and a relative secret-path are refused for the user file, accepted for .env", () => {
  const fx = envFixture({
    items: {
      ...LAYERS_ITEMS,
      "layers-cred": {
        name: "Layers credential",
        kind: "path",
        env: "LAYERS_CRED",
        input: "secret-path",
        needed: "optional",
      },
    },
  })
  const home = freshHome()
  for (const [key, value] of [
    ["LAYERS_HOME", "relative/home"],
    ["LAYERS_CRED", "relative/cred.json"],
  ]) {
    const e = refusal(() => withHome(home, () => setEnv(fx.ws, key, value, { layer: "user" })))
    assert.equal(e.code, "relative-path", key)
    assert.match(e.message, /the user file is read by every workspace — give an absolute or ~ path/)
    assert.ok(!fs.existsSync(userFileOf(home)), "nothing written")
    const ok = withHome(home, () => setEnv(fx.ws, key, value, { layer: "workspace" }))
    assert.equal(ok.layer, "workspace")
  }
  const dotenv = fs.readFileSync(path.join(fx.root, ".env"), "utf8")
  assert.match(dotenv, /^LAYERS_HOME=relative\/home$/m)
  assert.match(dotenv, /^LAYERS_CRED=relative\/cred\.json$/m)
  // an absolute or ~ path is fine in the user file
  withHome(home, () => setEnv(fx.ws, "LAYERS_HOME", "~/layers-home", { layer: "user" }))
  assert.match(fs.readFileSync(userFileOf(home), "utf8"), /^LAYERS_HOME=~\/layers-home$/m)
  assert.equal(fs.statSync(userFileOf(home)).mode & 0o777, 0o600)
  assert.equal(fs.statSync(path.dirname(userFileOf(home))).mode & 0o777, 0o700)
})

test("cr-dt-012 p-file-changed-during-write: a target changed between the plan and the rename is refused, run it again, nothing written", () => {
  const fx = envFixture()
  const home = freshHome()
  const file = writeUserFile(home, "LAYERS_KEY=old\n")
  const e = refusal(() =>
    withHome(home, () =>
      setEnv(fx.ws, "LAYERS_KEY", "mine-synthetic", {
        layer: "user",
        _afterPlan: () => fs.writeFileSync(file, "LAYERS_KEY=concurrent\n"),
      })
    )
  )
  assert.equal(e.code, "changed")
  assert.match(e.message, /run it again/)
  assert.equal(fs.readFileSync(file, "utf8"), "LAYERS_KEY=concurrent\n", "the other writer's content survives")
  assert.deepEqual(
    fs.readdirSync(path.dirname(file)).filter(f => f.endsWith(".tmp")),
    [],
    "no temporary file left behind"
  )
})

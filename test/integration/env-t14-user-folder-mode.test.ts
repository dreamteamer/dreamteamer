// cr-dt-012 Task 14 (ENV D31), issue h4: the user file's folder is owner-only, 0700. A writer that finds it
// looser tightens it when this user owns it, and refuses (exit 1, nothing written) when another user does.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, run, userFileOf, withHome } from "./cr-dt-012-lib.ts"
import { EnvRefusal, setEnv } from "../../src/setup/lib/env-write.ts"

const modeOf = (p: string): number => fs.statSync(p).mode & 0o777

test("cr-dt-012 t14 user-folder-mode: a user env folder left at 0755 is tightened to 0700 by the writer that owns it", () => {
  const fx = envFixture()
  const folder = path.dirname(fx.userFile)
  fs.mkdirSync(folder, { recursive: true })
  fs.chmodSync(folder, 0o755)
  const r = run(fx, ["env", "set", "LAYERS_KEY=folder-synthetic"])
  assert.equal(r.code, 0, r.out)
  assert.equal(modeOf(fx.userFile), 0o600)
  assert.equal(modeOf(folder), 0o700, "the folder is tightened to 0700")
})

test("cr-dt-012 t14 user-folder-mode: a loose user env folder another user owns is refused with exit 1, naming the folder's rule, and nothing is written", () => {
  const fx = envFixture()
  const folder = path.dirname(userFileOf(fx.home))
  fs.mkdirSync(folder, { recursive: true })
  fs.chmodSync(folder, 0o755)
  const own = process.getuid
  // the folder reads as another user's: this process's uid is one the folder's owner is not
  process.getuid = () => fs.statSync(folder).uid + 1
  try {
    assert.throws(
      () => withHome(fx.home, () => setEnv(fx.ws, "LAYERS_KEY", "other-owner-synthetic", { layer: "user" })),
      (e: unknown) =>
        e instanceof EnvRefusal &&
        e.exit === 1 &&
        e.code === "folder-mode" &&
        /folder/.test(e.message) &&
        /0700|chmod 700/.test(e.message) &&
        !e.message.includes("other-owner-synthetic")
    )
  } finally {
    process.getuid = own
  }
  assert.equal(fs.existsSync(userFileOf(fx.home)), false, "no file written")
  assert.deepEqual(fs.readdirSync(folder), [], "no temporary file left")
  assert.equal(modeOf(folder), 0o755, "another user's folder is never changed")
})

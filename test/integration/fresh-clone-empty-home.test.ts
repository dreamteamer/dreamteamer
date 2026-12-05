// cr-dt-012 Task 10: a fresh clone under an empty HOME reads a unit's key missing (cr-dt-011's lines 3, 8
// and 21 hold); with the user file holding it, the same clone reads it not missing, from the user file.
// Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, freshHome, run, writeUserFile } from "./cr-dt-012-lib.ts"
import { git } from "../helpers/ws.ts"

test("cr-dt-012 p-fresh-clone-empty-home: a fresh clone with no .env under an empty HOME reads the key missing; with the user file holding it, not missing from user", () => {
  const fx = envFixture()
  const dir = path.join(fs.mkdtempSync(path.join(process.env.DT_TEST_HOME as string, "clone-")), "clone")
  git(path.dirname(dir), ["clone", "-q", fx.root, dir])
  fs.symlinkSync(path.join(fx.root, "node_modules"), path.join(dir, "node_modules"), "dir")
  assert.ok(!fs.existsSync(path.join(dir, ".env")), "a fresh clone has no .env")
  const home = freshHome()
  const clone = { root: dir, home }
  assert.equal(run(clone, ["compile"]).code, 0)
  const rowOf = () =>
    (
      JSON.parse(run(clone, ["env", "--json"]).stdout).rows as { key: string; state: string; source: string | null }[]
    ).find(r => r.key === "LAYERS_KEY")
  const doctorLine = () =>
    run(clone, ["doctor"])
      .stdout.split("\n")
      .find(l => l.includes("Layers key")) ?? ""
  const listed = () =>
    (JSON.parse(run(clone, ["list", "env-setup-items", "--json"]).stdout) as { env?: string; state: string }[]).find(
      i => i.env === "LAYERS_KEY"
    )?.state
  assert.deepEqual([rowOf()?.state, rowOf()?.source], ["missing", null])
  assert.equal(listed(), "missing")
  assert.match(doctorLine(), /^ {2}⚠ Layers key/)
  writeUserFile(home, "LAYERS_KEY=held-synthetic\n")
  assert.deepEqual([rowOf()?.state, rowOf()?.source], ["ready", "user"])
  assert.equal(listed(), "ready")
  assert.match(doctorLine(), /^ {2}✔ Layers key.* · source user$/)
  assert.ok(!fs.existsSync(path.join(dir, ".env")), "reading wrote no .env")
})

// cr-dt-012 Task 2: every test child runs under one temporary HOME per run, so nothing a test does can
// read or write the operator's real user env file (~/.config/dreamteamer/env).
import test from "node:test"
import assert from "node:assert/strict"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { ENGINE_ROOT } from "../helpers/ws.ts"

test("cr-dt-012 p-engine-tests-temp-home: a CLI child resolves the user file under the run's temporary home", () => {
  const home = process.env.DT_TEST_HOME
  assert.ok(home, "the runner exports DT_TEST_HOME")
  // a child the way the helpers start the CLI: the test process's environment, inherited
  const mod = path.join(ENGINE_ROOT, "dist", "workspace", "userEnvPath.js")
  const r = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `import { userEnvPath } from ${JSON.stringify(mod)}; console.log(userEnvPath())`],
    { env: { ...process.env }, encoding: "utf8" }
  )
  assert.equal(r.status, 0, r.stderr)
  const file = r.stdout.trim()
  assert.ok(file.startsWith(home + path.sep), file)
  assert.equal(file, path.join(home, ".config", "dreamteamer", "env"))
  assert.notEqual(path.resolve(home), path.resolve(os.tmpdir()))
  assert.ok(!file.startsWith(os.userInfo().homedir + path.sep), "never the real home")
})

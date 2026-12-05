// scripts/run-named.ts end to end, in a scratch repo carrying a copy of the runner's scripts: a title
// runs exactly its own tests and exits with their verdict; an unknown title exits 1 having run nothing.
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync, execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ENGINE_ROOT, SPAWN_TIMEOUT_MS } from "../helpers/ws.ts"

function scratch(tests: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dt-run-named-"))
  fs.mkdirSync(path.join(root, "scripts"))
  for (const f of ["run-named.ts", "test.ts", "test-select.ts", "test-shards.ts", "test-reporter.ts"])
    fs.copyFileSync(path.join(ENGINE_ROOT, "scripts", f), path.join(root, "scripts", f))
  fs.writeFileSync(path.join(root, "scripts", "build.ts"), "// no engine to build in this scratch repo\n")
  fs.mkdirSync(path.join(root, "test", "unit"), { recursive: true })
  fs.mkdirSync(path.join(root, "test", "integration"), { recursive: true })
  for (const [rel, text] of Object.entries(tests)) fs.writeFileSync(path.join(root, rel), text)
  fs.writeFileSync(path.join(root, ".gitignore"), "test/.tmp/\n")
  execFileSync("git", ["init", "-q"], { cwd: root })
  return root
}

const runNamed = (root: string, title: string) => {
  const { NODE_TEST_CONTEXT: _ctx, ...env } = process.env
  return spawnSync(process.execPath, ["scripts/run-named.ts", title], {
    cwd: root,
    env: { ...env, NO_COLOR: "1", DT_TEST_LOCK_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "dt-run-named-lock-")) },
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT_MS,
    killSignal: "SIGKILL",
  })
}

test("run-named: a title runs only its own tests, and an unknown title exits 1", () => {
  const root = scratch({
    "test/unit/a.test.ts":
      "import { test } from 'node:test'; test('t line 1: one', () => {}); test('t line 10: ten', () => {});\n",
    "test/integration/b.test.ts":
      "import { test } from 'node:test'; test('t line 10: red', () => { throw new Error('x') });\n",
  })
  const one = runNamed(root, "t line 1")
  assert.equal(one.status, 0, one.stdout + one.stderr)
  assert.match(one.stdout, /1 test\(s\) titled "t line 1:" ran/, "line 10 is never selected by line 1")
  const ten = runNamed(root, "t line 10")
  assert.equal(ten.status, 1, "the red line-10 test is run and fails")
  const none = runNamed(root, "t line 2")
  assert.equal(none.status, 1)
  assert.match(none.stderr, /no test file names "t line 2:"/)
})

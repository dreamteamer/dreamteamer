// cr-dt-012 Task 2: one layered reader. Values come from the shell, the workspace .env and the user
// file, highest first; an empty or whitespace value is absent in its layer and the next one answers.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { flatEnv, layeredEnv, readEnvLayer } from "../../src/workspace/layeredEnv.ts"
import { userEnvPath } from "../../src/workspace/userEnvPath.ts"

/** A throwaway workspace root under the run's temporary home, with `.env` text and the user file's text. */
function fixture(dotenv: string | null, user: string | null) {
  const home = process.env.DT_TEST_HOME
  assert.ok(home, "the runner sets DT_TEST_HOME")
  const root = fs.mkdtempSync(path.join(home, "ws-"))
  if (dotenv !== null) fs.writeFileSync(path.join(root, ".env"), dotenv)
  const file = userEnvPath()
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  if (user !== null) fs.writeFileSync(file, user, { mode: 0o600 })
  else fs.rmSync(file, { force: true })
  return {
    ws: { root, pkg: {} },
    done: () => (fs.rmSync(root, { recursive: true, force: true }), fs.rmSync(file, { force: true })),
  }
}

test("cr-dt-012 p-empty-falls-through: an empty or whitespace shell value is absent, and .env answers", () => {
  const f = fixture("A=from-env\nB=from-env\n", null)
  try {
    const env = layeredEnv(f.ws, { A: "", B: "   " })
    assert.deepEqual(env.get("A"), { value: "from-env", source: "workspace", hides: [] })
    assert.deepEqual(env.get("B"), { value: "from-env", source: "workspace", hides: [] })
  } finally {
    f.done()
  }
})

test("cr-dt-012 p-empty-falls-through: an empty or whitespace .env value is absent, and the user file answers", () => {
  const f = fixture("A=\nB=  \n", "A=from-user\nB=from-user\n")
  try {
    const env = layeredEnv(f.ws, {})
    assert.deepEqual(env.get("A"), { value: "from-user", source: "user", hides: [] })
    assert.deepEqual(env.get("B"), { value: "from-user", source: "user", hides: [] })
    assert.equal(flatEnv(f.ws, {}).A, "from-user")
  } finally {
    f.done()
  }
})

test("cr-dt-012 p-empty-falls-through: a .env led by a byte-order mark reads its first key", () => {
  const f = fixture("\uFEFFFIRST=one\nSECOND=two\n", null)
  try {
    const env = layeredEnv(f.ws, {})
    assert.deepEqual(env.get("FIRST"), { value: "one", source: "workspace", hides: [] })
    assert.equal(readEnvLayer(f.ws, "workspace").get("FIRST"), "one")
  } finally {
    f.done()
  }
})

test("cr-dt-012 p-empty-falls-through: a key in both files and the shell reads shell, hiding workspace and user", () => {
  const f = fixture("K=ws\nW=ws\n", "K=user\nW=user\nU=user\n")
  try {
    const env = layeredEnv(f.ws, { K: "sh" })
    assert.deepEqual(env.get("K"), { value: "sh", source: "shell", hides: ["workspace", "user"] })
    assert.deepEqual(env.get("W"), { value: "ws", source: "workspace", hides: ["user"] })
    assert.deepEqual(env.get("U"), { value: "user", source: "user", hides: [] })
    assert.deepEqual(Object.fromEntries(readEnvLayer(f.ws, "user")), { K: "user", W: "user", U: "user" })
    assert.deepEqual(flatEnv(f.ws, { K: "sh" }), { K: "sh", W: "ws", U: "user" })
  } finally {
    f.done()
  }
})

test("cr-dt-012 p-engine-tests-temp-home: a unit test resolves the user file under the run's temporary home", () => {
  const home = process.env.DT_TEST_HOME
  assert.ok(home, "the runner exports DT_TEST_HOME")
  assert.equal(os.homedir(), home)
  assert.ok(userEnvPath().startsWith(home + path.sep), userEnvPath())
  assert.notEqual(
    path.resolve(home),
    path.resolve(os.tmpdir()),
    "the home is a fresh folder, never the temp folder itself"
  )
  assert.ok(!userEnvPath().startsWith(os.userInfo().homedir + path.sep), "never the real home")
})

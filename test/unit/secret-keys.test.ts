// cr-dt-012 Task 4: one secret predicate and one secret-path predicate (ENV D8, D23), over every
// declaration of a key — its items, its manifest entries and the unit inputs naming it.
import test from "node:test"
import assert from "node:assert/strict"
import { isSecret, isSecretPath } from "../../src/setup/lib/secretKeys.ts"

const item = (fields: Record<string, unknown> = {}) => ({ from: "env-setup-items/m/x", ...fields })

test("cr-dt-012 p-secret-suffix-floor: each secret suffix is secret with no declaration saying otherwise", () => {
  for (const s of ["_TOKEN", "_SECRET", "_PASSWORD", "_API_KEY", "_PRIVATE_KEY"]) {
    assert.equal(isSecret(`SERVICE${s}`, []), true, s)
    assert.equal(isSecret(`SERVICE${s}`, [item()]), true, s)
  }
  assert.equal(isSecret("SERVICE_HOME", []), false)
  assert.equal(isSecret("TOKEN_COUNT", []), false, "a suffix, not a substring")
})

test("cr-dt-012 p-secret-suffix-floor: secret: false and input: path override the suffix; secret: true needs none", () => {
  assert.equal(isSecret("SERVICE_TOKEN", [item({ secret: false })]), false)
  assert.equal(isSecret("SERVICE_TOKEN", [item({ input: "path" })]), false)
  assert.equal(isSecret("SERVICE_SECRET", [item({ input: "secret-path" })]), false)
  assert.equal(isSecret("PLAIN_NAME", [item({ secret: true })]), true)
  assert.equal(isSecret("PLAIN_NAME", [item(), { from: "m dreamteamer.env", secret: true }]), true)
})

test("cr-dt-012 p-secret-path-predicate: an item, an entry or a unit-only input declaring secret-path makes a secret path", () => {
  assert.equal(isSecretPath("CRED_FILE", [item({ input: "secret-path" })]), true, "an item")
  assert.equal(isSecretPath("CRED_FILE", [{ from: "m dreamteamer.env", input: "secret-path" }]), true, "an entry")
  assert.equal(
    isSecretPath("SERVICE_CLIENT_SECRET_PATH", [{ from: "unit m input cred", input: "secret-path" }]),
    true,
    "a unit-only input"
  )
  assert.equal(isSecretPath("WORK_FOLDER", [item({ input: "path" })]), false, "an ordinary path")
  assert.equal(isSecretPath("WORK_FOLDER", []), false)
  assert.equal(isSecret("SERVICE_CLIENT_SECRET_PATH", [{ from: "unit m input cred", input: "secret-path" }]), false)
})

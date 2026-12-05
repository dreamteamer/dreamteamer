// rnd/tests/dreamteamer/cr-dt-011-h6-grants-to-spellings — held-out, written by the test stage.
// grants_to in another case, with a trailing .app, or as a relative path is refused unless it is
// byte-equal to a builds of the same package; refused programs are refused in any case and with or
// without .app, even when the package claims to build them. Every refusal names the item.
import { test } from "node:test"
import assert from "node:assert/strict"
import { setupItemErrors } from "../../src/compile/lib/setupItemErrors.ts"

const PKG = { name: "@acme/memos", id: "memos", version: "1.0.0", env: [], vars: [] }
const build = (builds: string) => ({
  id: "memos/helper-build",
  module: "@acme/memos",
  fields: { name: "helper", kind: "cache", builds },
})
const grant = (grants_to: string) => ({
  id: "memos/helper-access",
  module: "@acme/memos",
  fields: { name: "access", kind: "permission", grant: "full-disk-access", grants_to },
})
const errors = (builds: string, to: string) => setupItemErrors([build(builds), grant(to)], [], [PKG]).errors

test("cr-dt-011 h6-grants-to-spellings: only a grants_to byte-equal to the package's builds compiles", () => {
  assert.deepEqual(errors("voice-memos-helper", "voice-memos-helper"), [])
  for (const to of ["Voice-Memos-Helper", "voice-memos-helper.app", "./voice-memos-helper", "bin/voice-memos-helper"]) {
    const e = errors("voice-memos-helper", to)
    assert.ok(e.length > 0, `grants_to ${to} compiled against builds voice-memos-helper`)
    assert.match(e.join("\n"), /env-setup-items\/memos\/helper-access/, `${to}: ${e.join("\n")}`)
  }
})

test("cr-dt-011 h6-grants-to-spellings: a refused program is refused in any case and with or without .app, even when built", () => {
  for (const program of ["TERMINAL", "iTerm.app", "Node", "Electron", "Code.app", "zsh", "Claude"]) {
    const e = errors(program, program)
    assert.ok(e.length > 0, `grants_to ${program} (also its builds) compiled`)
    assert.match(e.join("\n"), /memos\/helper-access: grants_to .* is refused/, `${program}: ${e.join("\n")}`)
  }
})

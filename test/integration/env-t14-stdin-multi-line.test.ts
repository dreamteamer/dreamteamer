// cr-dt-012 Task 14 (ENV D31), issue h1: dt env set KEY --stdin with a value of more than one line is
// refused by rule, exit 1, and writes nothing — never its first line kept and the rest dropped. Invented values.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, run } from "./cr-dt-012-lib.ts"
import type { EnvFixture } from "./cr-dt-012-lib.ts"

const dotenvOf = (fx: { root: string }): string | null => {
  try {
    return fs.readFileSync(path.join(fx.root, ".env"), "utf8")
  } catch {
    return null
  }
}
const userOf = (fx: EnvFixture): string | null => {
  try {
    return fs.readFileSync(fx.userFile, "utf8")
  } catch {
    return null
  }
}

test("cr-dt-012 t14 stdin-multi-line-refused: dt env set --stdin refuses a value of more than one line by rule (exit 1), naming the key, and writes neither file", () => {
  const fx = envFixture({ dotenv: "OTHER_KEY=kept\n", pkg: { vars: ["LAYERS_KEY"] } })
  for (const input of ["SNTF line one\nSNTF line two", "SNTF line one\r\nSNTF line two\r\n", "\nSNTF after a blank"]) {
    for (const flag of ["--user", "--workspace"]) {
      const r = run(fx, ["env", "set", "LAYERS_KEY", "--stdin", flag], { input })
      assert.equal(r.code, 1, `${flag} ${JSON.stringify(input)}: ${r.out}`)
      assert.match(r.out, /LAYERS_KEY/)
      assert.match(r.out, /one line; a rows key takes dt env add/)
      assert.doesNotMatch(r.out, /SNTF/, "no value printed")
      assert.equal(userOf(fx), null, "the user file is not written")
      assert.equal(dotenvOf(fx), "OTHER_KEY=kept\n", ".env is unchanged")
    }
  }
  // one line, with or without its trailing newline, is written as before
  const a = run(fx, ["env", "set", "LAYERS_KEY", "--stdin", "--user"], { input: "SNTF one line\n" })
  assert.equal(a.code, 0, a.out)
  assert.match(userOf(fx) ?? "", /^LAYERS_KEY="?SNTF one line"?$/m)
  const b = run(fx, ["env", "set", "LAYERS_KEY", "--stdin", "--workspace"], { input: "SNTF no newline" })
  assert.equal(b.code, 0, b.out)
  assert.match(dotenvOf(fx) ?? "", /^LAYERS_KEY="?SNTF no newline"?$/m)
  const read = run(fx, ["resolve", "${env:LAYERS_KEY}"])
  assert.equal(read.code, 0, read.out)
  assert.equal(read.stdout.trim(), "SNTF no newline")
})

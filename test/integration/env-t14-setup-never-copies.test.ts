// cr-dt-012 Task 14 (ENV D31), issue h7: dt setup never copies into the workspace .env a value the user
// file or the shell already holds, a secret included (ENV D16); a value the person gives is written.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, freshHome, run, writeUserFile } from "./cr-dt-012-lib.ts"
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

test("cr-dt-012 t14 setup-never-copies-lower-layer: dt setup never copies into .env a value the user file or the shell already holds, a secret included; a value the person gives is written", () => {
  const home = freshHome()
  const fx = envFixture()
  const folder = fs.mkdtempSync(path.join(home, "layers-home-"))
  writeUserFile(fx.home, `LAYERS_KEY=plain-user-only\nLAYERS_TOKEN=S3KRET-user-only\nLAYERS_HOME=${folder}\n`)
  const before = run(fx, ["env", "--json"])
  assert.equal(before.code, 0, before.out)
  const rows = JSON.parse(before.stdout).rows as { key: string; state: string; source: string | null }[]
  for (const k of ["LAYERS_KEY", "LAYERS_TOKEN", "LAYERS_HOME"])
    assert.equal(rows.find(x => x.key === k)?.source, "user", `${k} reads from the user file before setup`)
  const s = run(fx, ["setup", "layers"])
  assert.notEqual(s.code, 2, s.out)
  assert.doesNotMatch(s.out, /item:LAYERS_(KEY|TOKEN|HOME) — wrote \.env/, s.out)
  assert.doesNotMatch(s.out, /S3KRET/)
  const env = dotenvOf(fx) ?? ""
  assert.doesNotMatch(env, /LAYERS_KEY|LAYERS_TOKEN|LAYERS_HOME/, "nothing copied into .env")
  // the shell counts as a source too
  fs.rmSync(path.join(fx.root, ".env"), { force: true })
  writeUserFile(fx.home, `LAYERS_HOME=${folder}\n`)
  const sh = run(fx, ["setup", "layers"], {
    env: { LAYERS_KEY: "plain-shell-only", LAYERS_TOKEN: "S3KRET-shell-only" },
  })
  assert.notEqual(sh.code, 2, sh.out)
  assert.doesNotMatch(sh.out, /S3KRET/)
  assert.doesNotMatch(
    dotenvOf(fx) ?? "",
    /LAYERS_KEY|LAYERS_TOKEN|S3KRET|plain-shell-only/,
    "nothing copied from the shell"
  )
  // a value the person gives is written to .env, even while a lower layer holds another
  writeUserFile(fx.home, `LAYERS_KEY=plain-user-only\nLAYERS_TOKEN=S3KRET-user-only\nLAYERS_HOME=${folder}\n`)
  const given = run(fx, ["setup", "layers", "--input", "LAYERS_KEY=given-by-the-person"])
  assert.notEqual(given.code, 2, given.out)
  assert.match(given.out, /item:LAYERS_KEY — wrote \.env \(LAYERS_KEY\)/, given.out)
  const after = dotenvOf(fx) ?? ""
  assert.match(after, /^LAYERS_KEY=given-by-the-person$/m)
  assert.doesNotMatch(after, /LAYERS_TOKEN|LAYERS_HOME|S3KRET/, "only the given value is written")
  assert.equal(
    userOf(fx),
    `LAYERS_KEY=plain-user-only\nLAYERS_TOKEN=S3KRET-user-only\nLAYERS_HOME=${folder}\n`,
    "the user file is never written by dt setup"
  )
})

// cr-dt-012 held-out h6 (written by the test stage, not the builders): dt env move of two keys when the
// second fails its check. Either the whole move is refused before writing, or the first moves and the output
// says exactly which moved and which stayed; a key is never in both files unannounced, nor gone from .env
// without being in the user file. Fixed, the move runs again and reports its reach. Invented names and values.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, freshHome, run, LAYERS_ITEMS } from "./cr-dt-012-lib.ts"

const ITEMS = {
  ...LAYERS_ITEMS,
  FIRST_FOLDER: { name: "First folder", kind: "path", input: "path" },
  SECOND_FOLDER: { name: "Second folder", kind: "path", input: "path" },
}
const textOr = (file: string): string => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "")
const holds = (text: string, key: string) => new RegExp(`^${key}=`, "m").test(text)
type Row = { key: string; source: string | null }

test("cr-dt-012 h6-move-two-keys-second-fails: dt env move of two keys whose second fails its check leaves both files as a person can reason about", () => {
  const one = fs.mkdtempSync(path.join(freshHome(), "one-"))
  const two = fs.mkdtempSync(path.join(freshHome(), "two-"))
  const fx = envFixture({ items: ITEMS, dotenv: `FIRST_FOLDER=${one}\nSECOND_FOLDER=relative/two\n` })
  const dotenv = path.join(fx.root, ".env")
  const before = { dotenv: textOr(dotenv), user: textOr(fx.userFile) }

  const r = run(fx, ["env", "move", "FIRST_FOLDER", "SECOND_FOLDER", "--to", "user"])
  const after = { dotenv: textOr(dotenv), user: textOr(fx.userFile) }
  const rows = (JSON.parse(run(fx, ["env", "--json"]).stdout).rows as Row[]).filter(x => /_FOLDER$/.test(x.key))
  const where = `exit ${r.code}\n${r.out}\n.env: ${JSON.stringify(after.dotenv)}\nuser: ${JSON.stringify(after.user)}\nrows: ${JSON.stringify(rows)}`
  assert.notEqual(r.code, 0, `the second key fails its check, so the move does not succeed: ${where}`)
  assert.match(r.out, /SECOND_FOLDER/, `the refusal names SECOND_FOLDER: ${where}`)
  assert.match(r.out, /absolute or ~/, `the refusal names the absolute-or-~ rule: ${where}`)
  assert.doesNotMatch(r.out, /relative\/two/, `no value printed: ${where}`)
  for (const key of ["FIRST_FOLDER", "SECOND_FOLDER"]) {
    const inEnv = holds(after.dotenv, key)
    const inUser = holds(after.user, key)
    assert.ok(inEnv || inUser, `${key} is never removed from .env without being in the user file: ${where}`)
    if (inEnv && inUser)
      assert.match(
        r.out,
        new RegExp(`${key}[^\\n]*both|both[^\\n]*${key}`),
        `${key} in both files, unannounced: ${where}`
      )
  }
  assert.ok(
    holds(after.dotenv, "SECOND_FOLDER") && !holds(after.user, "SECOND_FOLDER"),
    `SECOND_FOLDER stays: ${where}`
  )
  const firstMoved = !holds(after.dotenv, "FIRST_FOLDER")
  let rest: string[]
  if (!firstMoved) {
    // refused as a whole, before writing
    assert.equal(r.code, 1, where)
    assert.deepEqual(after, before, `refused as a whole, so both files are unchanged: ${where}`)
    rest = ["FIRST_FOLDER", "SECOND_FOLDER"]
  } else {
    // a partial move must say which moved and which stayed
    assert.match(r.out, /FIRST_FOLDER[^\n]*moved|moved[^\n]*FIRST_FOLDER/, `says FIRST_FOLDER moved: ${where}`)
    assert.match(r.out, /SECOND_FOLDER[^\n]*(stay|not moved|left)/, `says SECOND_FOLDER stayed: ${where}`)
    assert.equal(rows.find(x => x.key === "FIRST_FOLDER")?.source, "user", where)
    rest = ["SECOND_FOLDER"]
  }
  assert.equal(rows.find(x => x.key === "SECOND_FOLDER")?.source, "workspace", where)
  console.log(`first move — ${firstMoved ? "partial" : "refused as a whole"}: ${r.out.trim()}`)

  fs.writeFileSync(dotenv, textOr(dotenv).replace("SECOND_FOLDER=relative/two", `SECOND_FOLDER=${two}`))
  const again = run(fx, ["env", "move", ...rest, "--to", "user"])
  assert.equal(again.code, 0, again.out)
  assert.match(again.out, /other workspaces without their own value now read (this|them)/, again.out)
  const final = { dotenv: textOr(dotenv), user: textOr(fx.userFile) }
  assert.ok(!holds(final.dotenv, "FIRST_FOLDER") && !holds(final.dotenv, "SECOND_FOLDER"), JSON.stringify(final))
  assert.match(final.user, new RegExp(`^FIRST_FOLDER=${one}$`, "m"))
  assert.match(final.user, new RegExp(`^SECOND_FOLDER=${two}$`, "m"))
  const rowsAfter = (JSON.parse(run(fx, ["env", "--json"]).stdout).rows as Row[]).filter(x => /_FOLDER$/.test(x.key))
  assert.deepEqual(rowsAfter.map(x => [x.key, x.source]).sort(), [
    ["FIRST_FOLDER", "user"],
    ["SECOND_FOLDER", "user"],
  ])
})

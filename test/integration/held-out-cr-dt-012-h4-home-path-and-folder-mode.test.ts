// cr-dt-012 held-out h4 (written by the test stage, not the builders): a HOME whose path holds a space and
// Hebrew letters gets its user file where it belongs, named correctly by dt env and dt doctor; and a user
// env folder that already exists with mode 0755 is tightened to 0700 or the write refused naming the folder
// and the chmod — never a file left in a folder others can read. Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, freshHome, run, userFileOf } from "./cr-dt-012-lib.ts"

const at = (home: string) => ({ home, env: { APPDATA: path.join(home, "AppData", "Roaming") } })
type Row = { key: string; state: string; source: string | null }

test("cr-dt-012 h4-home-path-and-folder-mode: a HOME with a space and Hebrew letters holds the user file, and dt env and dt doctor name it and read the key from it", () => {
  const fx = envFixture()
  // a space, a dash and four Hebrew letters (escaped: the public repo's leak scan keeps Hebrew text out of sources)
  const home = path.join(freshHome(), "Syn thetic \u2014 \u05e9\u05dc\u05d5\u05dd")
  fs.mkdirSync(home)
  const file = userFileOf(home)
  const set = run(fx, ["env", "set", "LAYERS_KEY=odd-home-synthetic"], at(home))
  assert.equal(set.code, 0, set.out)
  assert.match(set.out, /the user file/)
  assert.equal(fs.readFileSync(file, "utf8"), "LAYERS_KEY=odd-home-synthetic\n")
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700)

  const named = (shown: string) => shown === file || shown === "~/.config/dreamteamer/env"
  const json = run(fx, ["env", "--json"], at(home))
  assert.equal(json.code, 0, json.out)
  const j = JSON.parse(json.stdout) as { userFile: string; rows: Row[] }
  assert.ok(named(j.userFile), `dt env --json names the user file: ${j.userFile}`)
  const row = j.rows.find(r => r.key === "LAYERS_KEY") as Row
  assert.deepEqual([row.state, row.source], ["ready", "user"])
  const text = run(fx, ["env"], at(home))
  assert.equal(text.code, 0, text.out)
  const head = /^user file: (.+)$/m.exec(text.stdout)
  assert.ok(head && named(head[1]), `dt env names the user file:\n${text.stdout}`)
  assert.match(text.stdout, /^ {2}LAYERS_KEY\s+required\s+ready\s+user$/m)

  const doctor = run(fx, ["doctor", "--json"], at(home))
  const env = JSON.parse(doctor.stdout).capabilities.find((c: { name: string }) => c.name === "env")
  const check = env?.checks.find((c: { label: string }) => c.label === "user file")
  assert.equal(check?.state, "ok", doctor.out)
  assert.ok(named(check.detail), `dt doctor names the user file: ${check?.detail}`)
  const doctorText = run(fx, ["doctor"], at(home))
  assert.match(doctorText.out, /^ {2}✔ Layers key {2}set · source user$/m, doctorText.out)
})

test("cr-dt-012 h4-home-path-and-folder-mode: a user env folder that already exists with mode 0755 is tightened to 0700, or the write is refused naming the folder and the chmod", () => {
  const fx = envFixture()
  const home = freshHome()
  const folder = path.dirname(userFileOf(home))
  fs.mkdirSync(folder, { recursive: true })
  fs.chmodSync(folder, 0o755)
  const set = run(fx, ["env", "set", "LAYERS_KEY=open-folder-synthetic"], at(home))
  const folderMode = fs.statSync(folder).mode & 0o777
  const file = userFileOf(home)
  assert.doesNotMatch(set.out, /open-folder-synthetic/)
  if (set.code === 0) {
    assert.equal(fs.readFileSync(file, "utf8"), "LAYERS_KEY=open-folder-synthetic\n")
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, "the file is 0600")
    assert.equal(folderMode, 0o700, `written, so the folder was tightened to 0700 — it is ${folderMode.toString(8)}`)
  } else {
    assert.ok(!fs.existsSync(file), "refused, so no file")
    assert.match(set.out, /\.config\/dreamteamer/, `the refusal names the folder:\n${set.out}`)
    assert.match(set.out, /chmod 700/, `the refusal names the chmod to run:\n${set.out}`)
  }
  assert.ok(!(fs.existsSync(file) && folderMode & 0o077), "never a file in a folder others can read")
})

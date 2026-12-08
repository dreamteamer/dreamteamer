// cr-dt-012 held-out h2 (written by the test stage, not the builders): a hand-written user file with CRLF
// line endings, a byte-order mark, a key assigned twice, or no final newline is read, and written, as a
// person expects. Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { envFixture, run, writeUserFile } from "./cr-dt-012-lib.ts"
import type { EnvFixture } from "./cr-dt-012-lib.ts"

const BOM = "\uFEFF"
/** dt resolve renders only a key the workspace declares in dreamteamer.vars */
const VARS = { pkg: { vars: ["LAYERS_KEY", "PLAIN_KEY"] } }
const textOf = (fx: EnvFixture): string => fs.readFileSync(fx.userFile, "utf8")
const resolved = (fx: EnvFixture, key: string) => run(fx, ["resolve", `\${env:${key}}`])
type Row = { key: string; state: string; source: string | null }
const rowOf = (fx: EnvFixture, key: string): Row => {
  const r = run(fx, ["env", "--json"])
  assert.equal(r.code, 0, r.out)
  return (JSON.parse(r.stdout).rows as Row[]).find(x => x.key === key) as Row
}

/** dt env --json and dt resolve read `value` for LAYERS_KEY from the user file, with no stray byte. */
function readsBack(fx: EnvFixture, value: string, what: string) {
  const row = rowOf(fx, "LAYERS_KEY")
  assert.deepEqual([row.state, row.source], ["ready", "user"], `${what}: ${JSON.stringify(row)}`)
  const r = resolved(fx, "LAYERS_KEY")
  assert.equal(r.code, 0, `${what}: ${r.out}`)
  assert.equal(JSON.stringify(r.stdout), JSON.stringify(`${value}\n`), `${what}: no carriage return, no BOM, exact`)
}

test("cr-dt-012 h2-user-file-format-edges: a CRLF user file reads without a carriage return and keeps its other lines byte for byte after a write", () => {
  const fx = envFixture(VARS)
  writeUserFile(fx.home, "LAYERS_KEY=crlf-synthetic\r\nKEEP_ME=kept-synthetic\r\n")
  readsBack(fx, "crlf-synthetic", "CRLF read")
  const set = run(fx, ["env", "set", "PLAIN_KEY=v-synthetic"])
  assert.equal(set.code, 0, set.out)
  const after = textOf(fx)
  assert.ok(
    after.includes("LAYERS_KEY=crlf-synthetic\r\n"),
    `untouched line kept byte for byte: ${JSON.stringify(after)}`
  )
  assert.ok(after.includes("KEEP_ME=kept-synthetic\r\n"), `untouched line kept byte for byte: ${JSON.stringify(after)}`)
  readsBack(fx, "crlf-synthetic", "CRLF read after set")
  assert.equal(resolved(fx, "PLAIN_KEY").stdout, "v-synthetic\n")
  const unset = run(fx, ["env", "unset", "LAYERS_KEY"])
  assert.equal(unset.code, 0, unset.out)
  const gone = textOf(fx)
  assert.doesNotMatch(gone, /LAYERS_KEY/)
  assert.ok(gone.includes("KEEP_ME=kept-synthetic\r\n"), `untouched line kept byte for byte: ${JSON.stringify(gone)}`)
  assert.equal(resolved(fx, "PLAIN_KEY").stdout, "v-synthetic\n")
})

test("cr-dt-012 h2-user-file-format-edges: a user file starting with a byte-order mark reads its first key and keeps its lines after a write", () => {
  const fx = envFixture(VARS)
  writeUserFile(fx.home, `${BOM}LAYERS_KEY=bom-synthetic\nKEEP_ME=kept-synthetic\n`)
  readsBack(fx, "bom-synthetic", "BOM read")
  const set = run(fx, ["env", "set", "PLAIN_KEY=v-synthetic"])
  assert.equal(set.code, 0, set.out)
  const after = textOf(fx)
  // the mark may stay at the head of the file or go; it must never land anywhere else, and the lines stay
  const body = after.startsWith(BOM) ? after.slice(1) : after
  assert.ok(!body.includes(BOM), `no BOM inside the file: ${JSON.stringify(after)}`)
  assert.ok(body.startsWith("LAYERS_KEY=bom-synthetic\n"), `first line kept: ${JSON.stringify(after)}`)
  assert.ok(body.includes("\nKEEP_ME=kept-synthetic\n"), `other line kept: ${JSON.stringify(after)}`)
  readsBack(fx, "bom-synthetic", "BOM read after set")
  const unset = run(fx, ["env", "unset", "LAYERS_KEY"])
  assert.equal(unset.code, 0, unset.out)
  const left = textOf(fx).replace(/^\uFEFF/, "")
  assert.doesNotMatch(left, /LAYERS_KEY/, `unset removes the BOM-prefixed key: ${JSON.stringify(textOf(fx))}`)
  assert.ok(!left.includes(BOM), `no BOM inside the file: ${JSON.stringify(textOf(fx))}`)
  assert.match(left, /^KEEP_ME=kept-synthetic$/m)
})

test("cr-dt-012 h2-user-file-format-edges: a key assigned twice reads by one rule, and is never written to only one of its two lines", () => {
  const fx = envFixture(VARS)
  const twice = "LAYERS_KEY=first-synthetic\nLAYERS_KEY=second-synthetic\n"
  writeUserFile(fx.home, twice)
  const one = resolved(fx, "LAYERS_KEY")
  assert.equal(one.code, 0, one.out)
  assert.ok(["first-synthetic\n", "second-synthetic\n"].includes(one.stdout), `one of the two: ${one.stdout}`)
  assert.equal(resolved(fx, "LAYERS_KEY").stdout, one.stdout, "the same rule every time")
  assert.equal(rowOf(fx, "LAYERS_KEY").source, "user")

  /** a write that touches LAYERS_KEY: refused naming the duplicate and the file unchanged, or both lines gone */
  const write = (args: string[], what: string, check: (text: string) => void) => {
    const before = textOf(fx)
    const r = run(fx, args)
    const after = textOf(fx)
    if (r.code !== 0) {
      assert.match(r.out, /LAYERS_KEY/, `${what}: the refusal names the key:\n${r.out}`)
      assert.match(r.out, /more than once|twice|duplicat/i, `${what}: the refusal names the duplicate:\n${r.out}`)
      assert.equal(after, before, `${what}: refused, so the file is unchanged`)
    } else check(after)
  }
  write(["env", "set", "PLAIN_KEY=v-synthetic"], "set another key", after => {
    assert.match(after, /^PLAIN_KEY=v-synthetic$/m)
    assert.ok(after.includes(twice), `the two lines are left as they were: ${JSON.stringify(after)}`)
  })
  write(["env", "set", "LAYERS_KEY=third-synthetic"], "set the duplicated key", after => {
    const lines = after.split("\n").filter(l => l.startsWith("LAYERS_KEY="))
    assert.deepEqual(lines, ["LAYERS_KEY=third-synthetic"], `one line, the new value: ${JSON.stringify(after)}`)
    assert.equal(resolved(fx, "LAYERS_KEY").stdout, "third-synthetic\n")
  })
  write(["env", "unset", "LAYERS_KEY"], "unset the duplicated key", after => {
    assert.doesNotMatch(after, /LAYERS_KEY/, `both lines removed: ${JSON.stringify(after)}`)
    const r = run(fx, ["env", "--json"])
    const row = (JSON.parse(r.stdout).rows as Row[]).find(x => x.key === "LAYERS_KEY") as Row
    assert.notEqual(row.source, "user", "no value is left behind in the user file")
  })
})

test("cr-dt-012 h2-user-file-format-edges: a user file with no final newline gains a new key on its own line, never glued to the last", () => {
  const fx = envFixture(VARS)
  writeUserFile(fx.home, "KEEP_ME=kept-synthetic\nLAYERS_KEY=nonl-synthetic")
  readsBack(fx, "nonl-synthetic", "no-newline read")
  const set = run(fx, ["env", "set", "PLAIN_KEY=v-synthetic"])
  assert.equal(set.code, 0, set.out)
  const after = textOf(fx)
  assert.match(after, /^LAYERS_KEY=nonl-synthetic$/m, `last line intact: ${JSON.stringify(after)}`)
  assert.match(after, /^PLAIN_KEY=v-synthetic$/m, `new key on its own line: ${JSON.stringify(after)}`)
  assert.match(after, /^KEEP_ME=kept-synthetic$/m)
  readsBack(fx, "nonl-synthetic", "no-newline read after set")
  assert.equal(resolved(fx, "PLAIN_KEY").stdout, "v-synthetic\n")
  const unset = run(fx, ["env", "unset", "LAYERS_KEY"])
  assert.equal(unset.code, 0, unset.out)
  assert.doesNotMatch(textOf(fx), /LAYERS_KEY/)
  assert.match(textOf(fx), /^PLAIN_KEY=v-synthetic$/m)
  assert.match(textOf(fx), /^KEEP_ME=kept-synthetic$/m)
})

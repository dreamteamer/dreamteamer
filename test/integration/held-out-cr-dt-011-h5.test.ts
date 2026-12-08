// rnd/tests/dreamteamer/cr-dt-011-h5-values-edges — held-out, written by the test stage.
// An empty value never reads ready, even when `values` lists the empty string; a value with
// surrounding whitespace is judged exactly as the engine's env reader (parseEnvValues) parses it, and
// the probe, dt status, dt doctor and dt list agree.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace } from "../helpers/ws.ts"
import { run, writeItem, listed, doctorBlock, statusLine } from "./held-out-cr-dt-011-lib.ts"
import { parseEnvValues } from "../../src/workspace/parseEnvValues.ts"
import { probe } from "../../src/setup/items/probe.ts"

const platform = (root: string) => ({ os: process.platform, arch: process.arch, root, home: path.join(root, ".home") })

/** The state each verb shows for the one item of the workspace's own module. */
const verbs = (root: string, id: string, name: string) => {
  const l = listed(root)[id]
  const d = doctorBlock(run(root, ["doctor"]).stdout, "default")
  const row = d.split("\n").find(x => x.includes(name)) ?? ""
  const s = statusLine(run(root, ["status"]).stdout, "default")
  return {
    list: l?.state,
    doctorReady: /✔/.test(row),
    doctorRow: row,
    statusReady: /^ {2}default\s+ready\b/.test(s),
    statusLine: s,
  }
}

test("cr-dt-011 h5-values-edges: an empty value never reads ready, even when values lists the empty string", () => {
  const f = workspace({ compile: false })
  const own = path.join(f.root, "modules", "default")
  const fields = { name: "Empty pick", kind: "env-var", values: ["", "a", "b"] }
  writeItem(own, "H5_EMPTY", fields)
  const c = run(f.root, ["compile"])
  if (c.code !== 0) {
    // refusing a values list that holds the empty string also keeps it from ever reading ready
    assert.match(c.stdout + c.stderr, /H5_EMPTY/, c.stdout + c.stderr)
    return
  }
  fs.writeFileSync(path.join(f.root, ".env"), "H5_EMPTY=\n")
  const env = Object.fromEntries(parseEnvValues(fs.readFileSync(path.join(f.root, ".env"), "utf8")))
  // the compiled record carries env equal to its id; the probe reads the record as compiled
  const p = probe(
    { id: "H5_EMPTY", module: "default", modules: ["default"], fields: { ...fields, env: "H5_EMPTY" } } as any,
    env,
    platform(f.root)
  )
  assert.notEqual(p.status, "ready", `the probe reads ${p.status}`)
  const v = verbs(f.root, "H5_EMPTY", "Empty pick")
  assert.notEqual(v.list, "ready", `dt list reads ${v.list}`)
  assert.equal(v.doctorReady, false, v.doctorRow)
  assert.equal(v.statusReady, false, v.statusLine)
})

for (const [label, line] of [
  ["quoted with spaces", 'H5_LANG=" he "'],
  ["unquoted with a leading space", "H5_LANG= he"],
] as const)
  test(`cr-dt-011 h5-values-edges: a value ${label} is judged as parseEnvValues parses it, the same in every verb`, () => {
    const f = workspace({ compile: false })
    const own = path.join(f.root, "modules", "default")
    const fields = { name: "Lang pick", kind: "env-var", values: ["he", "en"] }
    writeItem(own, "H5_LANG", fields)
    const c = run(f.root, ["compile"])
    assert.equal(c.code, 0, c.stdout + c.stderr)
    fs.writeFileSync(path.join(f.root, ".env"), `${line}\n`)
    const parsed = parseEnvValues(`${line}\n`).get("H5_LANG")
    const expectReady = parsed !== undefined && parsed.trim() !== "" && fields.values.includes(parsed)
    const p = probe(
      { id: "H5_LANG", module: "default", modules: ["default"], fields: { ...fields, env: "H5_LANG" } } as any,
      { H5_LANG: parsed },
      platform(f.root)
    )
    assert.equal(p.status === "ready", expectReady, `probe on parsed ${JSON.stringify(parsed)} reads ${p.status}`)
    const v = verbs(f.root, "H5_LANG", "Lang pick")
    assert.equal(v.list === "ready", expectReady, `dt list reads ${v.list} for parsed ${JSON.stringify(parsed)}`)
    assert.equal(v.doctorReady, expectReady, `dt doctor: ${v.doctorRow}`)
    assert.equal(v.statusReady, expectReady, `dt status: ${v.statusLine}`)
    if (!expectReady) assert.equal(v.list, "blocked", "a value outside values reads blocked")
  })

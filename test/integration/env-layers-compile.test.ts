// cr-dt-012 Task 3: every engine reader of env values reads the layers — a key held only in the user
// file renders in dt resolve, draws no compile warning and reads not missing in dt status and dt doctor;
// compile names a shell export that hides a file's value, and never says "no .env"; dt run injects nothing.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, run, writeUserFile } from "./cr-dt-012-lib.ts"
import { ENGINE_ROOT } from "../helpers/ws.ts"

const ALL_KEYS =
  "LAYERS_KEY=from-user\nLAYERS_HOME=/tmp/layers-home-synthetic\nLAYERS_TOKEN=tok-synthetic\nPLAIN_KEY=plain\n"

test("cr-dt-012 l13-user-file-key-renders: a key only in the user file renders, draws no compile warning, and reads not missing", () => {
  const fx = envFixture({ pkg: { vars: ["LAYERS_KEY"] } })
  writeUserFile(fx.home, "LAYERS_KEY=user-only-value\n")
  assert.ok(!fs.existsSync(path.join(fx.root, ".env")), "no workspace .env")
  const r = run(fx, ["resolve", "${env:LAYERS_KEY}/x"])
  assert.equal(r.code, 0, r.out)
  assert.equal(r.stdout.trim(), "user-only-value/x")
  const c = run(fx, ["compile"])
  assert.equal(c.code, 0, c.out)
  assert.ok(!c.out.split("\n").some(l => l.includes("LAYERS_KEY")), c.out)
  const status = run(fx, ["status"])
  assert.ok(!/LAYERS_KEY[^\n]*missing|missing[^\n]*LAYERS_KEY/.test(status.out), status.out)
  const doctor = run(fx, ["doctor"])
  const row = doctor.out.split("\n").find(l => l.includes("Layers key"))
  assert.ok(row, doctor.out)
  assert.doesNotMatch(row, /missing/, row)
})

test("cr-dt-012 p-compile-shadow-and-no-env-line: a shell export over a file's value prints the shadowing line", () => {
  const fx = envFixture({ dotenv: "LAYERS_KEY=from-ws\n" })
  const c = run(fx, ["compile"], { env: { LAYERS_KEY: "from-shell" } })
  assert.equal(c.code, 0, c.out)
  const lines = c.out.split("\n").filter(l => /LAYERS_KEY: the shell's value hides/.test(l))
  assert.equal(lines.length, 1, c.out)
  assert.match(lines[0], /⚠ LAYERS_KEY: the shell's value hides this workspace's \.env/)
  assert.doesNotMatch(c.out, /from-ws|from-shell/, "names only, never values")
})

test("cr-dt-012 p-compile-shadow-and-no-env-line: with every key in the user file and no .env, compile prints no 'no .env' line", () => {
  const fx = envFixture({ pkg: { vars: ["LAYERS_KEY"] } })
  writeUserFile(fx.home, ALL_KEYS)
  const c = run(fx, ["compile"])
  assert.equal(c.code, 0, c.out)
  assert.doesNotMatch(c.out, /no \.env/)
  assert.doesNotMatch(c.out, /not set|missing/, c.out)
  // and with nothing set anywhere, the warning is per key, naming dt env set — still no "no .env"
  fs.rmSync(fx.userFile)
  const bare = run(fx, ["compile"])
  assert.doesNotMatch(bare.out, /no \.env/)
  assert.match(bare.out, /⚠ module @synthetic\/plain declares env key PLAIN_KEY — not set \(dt env set PLAIN_KEY\)/)
})

test("cr-dt-012 p-dt-run-injects-nothing: a script dt run starts reads a user-file key through the engine, with source user", () => {
  const script = `import { spawnSync } from "node:child_process"
const { layeredEnv } = await import(process.env.LAYERED_MODULE)
const r = spawnSync(process.execPath, [process.env.DT_BIN, "resolve", "\${env:LAYERS_KEY}"], { encoding: "utf8" })
console.log(JSON.stringify({
  inEnv: Object.prototype.hasOwnProperty.call(process.env, "LAYERS_KEY"),
  resolved: r.stdout.trim(),
  source: layeredEnv({ root: process.cwd() }).get("LAYERS_KEY")?.source ?? null,
}))
`
  const fx = envFixture({
    pkg: { vars: ["LAYERS_KEY"] },
    layersPkg: { scripts: { probe: "probe.mjs" } },
    layersFiles: { "probe.mjs": script },
  })
  writeUserFile(fx.home, "LAYERS_KEY=user-run-value\n")
  const r = run(fx, ["run", "@synthetic/layers", "probe"], {
    env: {
      DT_BIN: path.join(ENGINE_ROOT, "bin", "dreamteamer.js"),
      LAYERED_MODULE: path.join(ENGINE_ROOT, "dist", "workspace", "layeredEnv.js"),
    },
  })
  assert.equal(r.code, 0, r.out)
  const got = JSON.parse(r.stdout.trim().split("\n").pop())
  assert.deepEqual(got, { inEnv: false, resolved: "user-run-value", source: "user" })
})

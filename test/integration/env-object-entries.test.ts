// cr-dt-012 Task 4: an object entry of dreamteamer.env / vars is a key every engine reader sees — a unit
// input naming one validates, plans, writes through dt setup and shows in dt status and dt doctor; a
// workspace object var compiles and renders; two declarations of one key that disagree on scope or secret
// are refused, naming both; and the secret-path predicate sees a key only a unit input declares.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, run, LAYERS_ITEMS } from "./cr-dt-012-lib.ts"
import { readFile } from "../helpers/ws.ts"
import { openWorkspace } from "../../src/openWorkspace.ts"
import { envDeclarations, isSecretPath } from "../../src/setup/lib/secretKeys.ts"

/** An extension whose one unit reads OBJ_KEY (declared as an object entry) and writes it through the engine. */
const OBJ_ENTRY = `export const apiVersion = 1
const inspect = ctx => ({ checks: [{ id: "objkey.key", status: ctx.env.OBJ_KEY ? "ready" : "missing", title: "object key", detail: ctx.env.OBJ_KEY ? "set" : "unset" }] })
const plan = (ctx, inputs) => ({ actions: [{ id: "write-key", title: "write OBJ_KEY", env: { OBJ_KEY: inputs.obj } }] })
export default () => ({ setup: [{ id: "objkey", version: 1, inputs: [{ id: "obj", kind: "string", env: "OBJ_KEY", required: true, title: "object key" }], inspect, plan }] })
`
const SECRET_PATH_ENTRY = `export const apiVersion = 1
export default () => ({ setup: [{ id: "cred", version: 1, inputs: [{ id: "cred", kind: "secret-path", env: "SVC_CLIENT_SECRET_PATH", required: false, title: "credential file" }], inspect: () => ({ checks: [] }), plan: () => ({}) }] })
`

test("cr-dt-012 p-object-entry-key-through-setup: a unit input naming an object-entry key validates, plans, writes, and shows in status and doctor", () => {
  const fx = envFixture({
    items: {},
    plainEnv: null,
    layersPkg: {
      extension: "./entry.js",
      env: [{ name: "OBJ_KEY", description: "a synthetic object entry", example: "obj-example" }],
    },
    layersFiles: { "entry.js": OBJ_ENTRY },
  })
  const before = run(fx, ["status"])
  assert.match(before.out, /objkey .*object key missing/, before.out)
  const s = run(fx, ["setup", "objkey", "--input", "obj=object-value-synthetic"])
  assert.equal(s.code, 0, s.out)
  assert.match(readFile(fx.root, ".env"), /^OBJ_KEY=object-value-synthetic$/m)
  assert.doesNotMatch(s.out, /object-value-synthetic/, "the value is never printed")
  const after = run(fx, ["status"])
  const line = after.out.split("\n").find(l => /^\s+objkey /.test(l))
  assert.ok(line, after.out)
  assert.doesNotMatch(line, /missing/, line)
  const doctor = run(fx, ["doctor"])
  assert.match(doctor.out, /object key/, doctor.out)
  assert.doesNotMatch(
    doctor.out.split("\n").find(l => l.includes("object key")),
    /missing/
  )
})

test("cr-dt-012 p-workspace-object-vars-compile: a workspace object dreamteamer.vars entry compiles and renders in dt resolve", () => {
  const fx = envFixture({
    pkg: { vars: [{ name: "OBJ_VAR", description: "a synthetic var", example: "/tmp/x" }] },
    dotenv: "OBJ_VAR=/tmp/obj-var-synthetic\n",
  })
  const c = run(fx, ["compile"])
  assert.equal(c.code, 0, c.out)
  const r = run(fx, ["resolve", "${env:OBJ_VAR}/y"])
  assert.equal(r.code, 0, r.out)
  assert.equal(r.stdout.trim(), "/tmp/obj-var-synthetic/y")
})

test("cr-dt-012 p-scope-secret-disagree-refused: two declarations of one key that disagree on secret are refused, naming both", () => {
  const fx = envFixture({ items: { "layers-key": { ...LAYERS_ITEMS["layers-key"], secret: true } } })
  const pkg = path.join(fx.root, "node_modules", "@synthetic", "plain", "package.json")
  const p = JSON.parse(fs.readFileSync(pkg, "utf8"))
  p.dreamteamer.env = [{ name: "LAYERS_KEY", secret: false }]
  fs.writeFileSync(pkg, JSON.stringify(p))
  const c = run(fx, ["compile"])
  assert.notEqual(c.code, 0, c.out)
  assert.match(
    c.out,
    /LAYERS_KEY is declared by env-setup-items\/layers\/layers-key and by @synthetic\/plain's dreamteamer\.env with another secret — they must agree/
  )
})

test("cr-dt-012 p-scope-secret-disagree-refused: two declarations of one key that disagree on scope are refused, naming both", () => {
  const fx = envFixture({ items: { "layers-key": { ...LAYERS_ITEMS["layers-key"], scope: "user" } } })
  const pkg = path.join(fx.root, "node_modules", "@synthetic", "plain", "package.json")
  const p = JSON.parse(fs.readFileSync(pkg, "utf8"))
  p.dreamteamer.env = [{ name: "LAYERS_KEY", scope: "workspace" }]
  fs.writeFileSync(pkg, JSON.stringify(p))
  const c = run(fx, ["compile"])
  assert.notEqual(c.code, 0, c.out)
  assert.match(
    c.out,
    /LAYERS_KEY is declared by env-setup-items\/layers\/layers-key and by @synthetic\/plain's dreamteamer\.env with another scope — they must agree/
  )
  // agreeing declarations compile
  p.dreamteamer.env = [{ name: "LAYERS_KEY", scope: "user" }]
  fs.writeFileSync(pkg, JSON.stringify(p))
  assert.equal(run(fx, ["compile"]).code, 0)
})

test("cr-dt-012 p-secret-path-predicate: envDeclarations gathers a key only a unit input declares, and isSecretPath sees it", async () => {
  const fx = envFixture({
    items: {},
    plainEnv: null,
    layersPkg: { extension: "./entry.js", env: ["SVC_CLIENT_SECRET_PATH"] },
    layersFiles: { "entry.js": SECRET_PATH_ENTRY },
  })
  const ws = await openWorkspace(fx.root)
  const decls = envDeclarations(ws)
  assert.equal(isSecretPath("SVC_CLIENT_SECRET_PATH", decls.get("SVC_CLIENT_SECRET_PATH") ?? []), true)
  assert.equal(isSecretPath("LAYERS_HOME", decls.get("LAYERS_HOME") ?? []), false)
})

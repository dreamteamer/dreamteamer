// cr-dt-012 Task 10: the engine's rows of the output inventory. A secret key and a secret-path key never
// render (`dt resolve` exits 2, renderTemplate throws, naming the key); the scaffold teaches a way the
// engine accepts; and line 3's sweep — three sentinels in each layer in turn, over every engine output the
// line lists. Invented names and values throughout; every path lies under the run's DT_TEST_HOME.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, freshHome, inside, run, withHome, writeUserFile, LAYERS_ITEMS } from "./cr-dt-012-lib.ts"
import type { EnvFixture } from "./cr-dt-012-lib.ts"
import { fakeTty } from "../helpers/fakeTty.ts"
import { ttyIO } from "../../src/setup/ttyIO.ts"
import { envCommand } from "../../src/commands/envCommand.ts"
import { envContext } from "../../src/workspace/envContext.ts"
import { renderTemplate } from "../../src/workspace/renderTemplate.ts"
import { openWorkspace } from "../../src/openWorkspace.ts"

/** LAYERS_TOKEN is a secret item, LAYERS_HOME an ordinary path item; LAYERS_SPATH is the unit's secret-path. */
const ITEMS = LAYERS_ITEMS

/** A setup unit with an env action (SENTINEL_LABEL) and a secret-path input, whose rows name keys only. */
const ENTRY = `export const apiVersion = 1
const rows = ctx => [
  { id: "sentinel.token", status: ctx.env.LAYERS_TOKEN ? "configured" : "missing", title: "sentinel token", detail: ctx.env.LAYERS_TOKEN ? "set" : "not set", fix: "dt env set LAYERS_TOKEN" },
  { id: "sentinel.spath", status: ctx.env.LAYERS_SPATH ? "configured" : "missing", title: "sentinel key file", detail: ctx.env.LAYERS_SPATH ? "set" : "not set", fix: "dt env set LAYERS_SPATH" },
]
const inspect = ctx => ({ checks: rows(ctx) })
const plan = (ctx, inputs = {}) => ({
  checks: rows(ctx),
  actions: [{ id: "write-label", title: "write SENTINEL_LABEL into .env", env: { SENTINEL_LABEL: inputs.label }, state: inputs.label ? "ready" : "needs-input" }],
  needs: inputs.label ? [] : ["label"],
})
export default function activate() {
  return { setup: [{ id: "sentinel", version: 1, inputs: [
    { id: "label", kind: "string", env: "SENTINEL_LABEL", required: true, title: "label" },
    { id: "spath", kind: "secret-path", env: "LAYERS_SPATH", required: false, title: "key file" },
  ], inspect, plan }] }
}
`

function sentinelFixture(): EnvFixture {
  const fx = envFixture({
    items: ITEMS,
    layersPkg: { extension: "./entry.js", vars: ["SENTINEL_LABEL", { name: "LAYERS_SPATH", input: "secret-path" }] },
    layersFiles: { "entry.js": ENTRY },
    pkg: { vars: ["LAYERS_TOKEN", "LAYERS_SPATH", "LAYERS_HOME"] },
  })
  const repo = run(fx, [
    "add",
    "repos",
    "sentinel-repo",
    "--url",
    "https://example.invalid/sentinel.git",
    "--path",
    "${env:LAYERS_HOME}/sentinel-repo",
  ])
  assert.equal(repo.code, 0, repo.out)
  return fx
}

test("cr-dt-012 p-resolve-refuses-secret-keys: dt resolve exits 2 on a secret and a secret-path key, renderTemplate throws naming the key, an ordinary path renders", async () => {
  const fx = sentinelFixture()
  const base = freshHome()
  writeUserFile(fx.home, `LAYERS_TOKEN=S3KRET-r1\nLAYERS_SPATH=${base}/SPATH-r1\nLAYERS_HOME=${base}/OPATH-r1\n`)
  for (const [template, key] of [
    ["${env:LAYERS_TOKEN}", "LAYERS_TOKEN"],
    ["${env:LAYERS_SPATH}/x", "LAYERS_SPATH"],
  ]) {
    const r = run(fx, ["resolve", template])
    assert.equal(r.code, 2, r.out)
    assert.match(r.out, new RegExp(`\\$\\{env:${key}\\} names a secret`))
    assert.doesNotMatch(r.out, /S3KRET|SPATH-/)
  }
  const ok = run(fx, ["resolve", "${env:LAYERS_HOME}/x"])
  assert.equal(ok.code, 0, ok.out)
  assert.equal(ok.stdout.trim(), `${base}/OPATH-r1/x`)
  const ws = await openWorkspace(fx.root)
  withHome(fx.home, () => {
    const ctx = envContext(ws)
    assert.throws(() => renderTemplate("${env:LAYERS_TOKEN}", ctx), /LAYERS_TOKEN/)
    assert.throws(() => renderTemplate("${env:LAYERS_SPATH}", ctx), /LAYERS_SPATH/)
    assert.equal(renderTemplate("${env:LAYERS_HOME}", ctx), `${base}/OPATH-r1`)
  })
  // compile's own render of a storage path refuses the same key, naming it and never its value
  const store = envFixture({
    pkg: { vars: ["LAYERS_TOKEN"] },
    collections: {
      jots: {
        description: "A synthetic note kept on this machine.",
        ids: { from: "{{ name | slug }}" },
        storage: { path: "${env:LAYERS_TOKEN}/jots", suffix: "jot" },
        fields: { name: { type: "string", required: true } },
      },
    },
  })
  writeUserFile(store.home, "LAYERS_TOKEN=S3KRET-r2\n")
  const c = run(store, ["compile"])
  assert.match(
    c.out,
    /storage\.path \$\{env:LAYERS_TOKEN\}\/jots cannot render on this machine — \$\{env:LAYERS_TOKEN\} names a secret/
  )
  assert.doesNotMatch(c.out, /S3KRET/)
})

test("cr-dt-012 p-scaffold-token-text: the --extension scaffold names dt env set in a terminal, and running it writes the key with no value on a command line", async () => {
  const fx = envFixture()
  const add = run(fx, ["add", "modules", "--name", "kit", "--extension"])
  assert.equal(add.code, 0, add.out)
  const readme = fs.readFileSync(path.join(fx.root, "modules/kit/README.md"), "utf8")
  const entry = fs.readFileSync(path.join(fx.root, "modules/kit/src/extension.js"), "utf8")
  for (const text of [readme, entry]) {
    assert.match(text, /dt env set KIT_TOKEN/)
    assert.doesNotMatch(text, /--input token/)
  }
  assert.match(readme, /Modules › kit › Environment/)
  assert.equal(run(fx, ["compile"]).code, 0)
  const before = run(fx, ["status"])
  assert.match(before.stdout, /KIT_TOKEN missing\s+→ dt env set KIT_TOKEN/)
  // the README's command, at a terminal: typed at the hidden prompt, never drawn
  const { keyboard, screen } = fakeTty()
  const io = ttyIO({ input: keyboard, output: screen })
  try {
    const running = inside(fx.root, fx.home, () => envCommand(["set", "KIT_TOKEN"], { io }))
    await screen.shows(/KIT_TOKEN \(secret, required; kit\) → the user file \(hidden, enter to skip\): $/)
    keyboard.write("S3KRET-scaffold\r")
    assert.equal(await running, 0, screen.text)
  } finally {
    io.close()
  }
  assert.doesNotMatch(screen.text, /S3KRET/)
  assert.match(fs.readFileSync(fx.userFile, "utf8"), /^KIT_TOKEN=S3KRET-scaffold$/m)
  const after = run(fx, ["status"])
  assert.match(after.stdout, /^ {2}kit\s+(ready|configured)$/m)
  assert.doesNotMatch(after.out, /KIT_TOKEN missing|S3KRET/)
})

type Layer = "shell" | "workspace" | "user"

/** dt status without its repo list's lines (`  absent: <id> → <path>`), the one place line 3 lets the ordinary path appear. */
const outsideRepoList = (out: string): string =>
  out
    .split("\n")
    .filter(l => !/^ {2}absent: \S+ → /.test(l))
    .join("\n")

test("cr-dt-012 l03-sentinel-engine: a secret's and a secret file's sentinels appear in no engine output, from any layer; an ordinary path only in status's repo list and resolve", () => {
  let n = 0
  for (const layer of ["shell", "workspace", "user"] as Layer[]) {
    for (const spathKind of ["absent", "folder"] as const) {
      n++
      const fx = sentinelFixture()
      const base = freshHome()
      const secret = `S3KRET-${n}`
      const spath = spathKind === "absent" ? `${base}/SPATH-${n}` : `${base}/SPATH-${n}-dir/`
      if (spathKind === "folder") fs.mkdirSync(spath)
      const opath = `${base}/OPATH-${n}`
      const values = { LAYERS_TOKEN: secret, LAYERS_SPATH: spath, LAYERS_HOME: opath }
      const text = Object.entries(values)
        .map(([k, v]) => `${k}=${v}\n`)
        .join("")
      const env = layer === "shell" ? values : {}
      if (layer === "workspace") fs.writeFileSync(path.join(fx.root, ".env"), text)
      if (layer === "user") writeUserFile(fx.home, text)
      const outs: [string, string][] = []
      const sweep = (args: string[], codes: number[] = [0]) => {
        const r = run(fx, args, { env })
        assert.ok(codes.includes(r.code as number), `dt ${args.join(" ")} (${layer}): exit ${r.code}\n${r.out}`)
        outs.push([args.join(" "), r.out])
        return r
      }
      sweep(["compile"])
      sweep(["env"])
      sweep(["env", "--json"])
      sweep(["doctor"])
      sweep(["doctor", "--json"])
      sweep(["status"])
      sweep(["resolve", "${env:LAYERS_TOKEN}"], [2])
      sweep(["resolve", "${env:LAYERS_SPATH}"], [2])
      const resolved = sweep(["resolve", "${env:LAYERS_HOME}/r"])
      assert.equal(resolved.stdout.trim(), `${opath}/r`)
      sweep(["setup", "sentinel", "--json"], [0, 1, 3])
      sweep(["setup", "sentinel", "--input", "label=label-synthetic"], [0, 1, 3])
      sweep(["setup", "--json"], [0, 1, 3])
      for (const [what, out] of outs) {
        assert.ok(!out.includes(secret), `${layer}/${spathKind}: dt ${what} printed the secret\n${out}`)
        assert.ok(
          !out.includes(`SPATH-${n}`),
          `${layer}/${spathKind}: dt ${what} printed the secret file's path\n${out}`
        )
        // the ordinary path: dt resolve prints it, and dt status only on its repo list's lines (cr1)
        const checked = what === "status" ? outsideRepoList(out) : what.startsWith("resolve") ? "" : out
        assert.ok(
          !checked.includes(`OPATH-${n}`),
          `${layer}/${spathKind}: dt ${what} printed the ordinary path\n${out}`
        )
      }
      const status = outs.find(([w]) => w === "status")?.[1] ?? ""
      assert.match(status, new RegExp(`absent: sentinel-repo → \\S*/OPATH-${n}/sentinel-repo`))
      // the folder branch is swept: doctor names the key and the rule, never the folder
      if (spathKind === "folder") {
        const doctor = outs.find(([w]) => w === "doctor")?.[1] ?? ""
        assert.match(doctor, /LAYERS_SPATH names a folder, not a file — dt env set LAYERS_SPATH/)
      } else {
        const doctor = outs.find(([w]) => w === "doctor")?.[1] ?? ""
        assert.match(doctor, /LAYERS_SPATH names no file — dt env set LAYERS_SPATH/)
      }
    }
  }
})

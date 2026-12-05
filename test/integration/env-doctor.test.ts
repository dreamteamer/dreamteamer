// cr-dt-012 Task 9: what `dt doctor` adds — an env section with the user file's path and its three
// conditions, a warning per key the shell hides, a warning per scope: workspace key the user file holds,
// and `source` on each env row. Never a value. Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import { envFixture, run, writeUserFile, LAYERS_ITEMS } from "./cr-dt-012-lib.ts"

type Check = { label: string; state: string; detail?: string; fix?: string; source?: string | null }
type Cap = { name: string; verdict: string; checks: Check[] }
const board = (fx: Parameters<typeof run>[0], env: Record<string, string> = {}): Cap[] => {
  const r = run(fx, ["doctor", "--json"], { env })
  assert.equal(r.code, 0, r.out)
  return JSON.parse(r.stdout).capabilities as Cap[]
}

test("cr-dt-012 l09-shell-shadowing: dt env shows source shell, and dt doctor warns, naming the key and the file it hides", () => {
  const fx = envFixture({ dotenv: "LAYERS_KEY=in-dotenv-synthetic\n" })
  writeUserFile(fx.home, "LAYERS_HOME=/tmp/layers-shadow-home\n")
  const shell = { LAYERS_KEY: "from-shell-synthetic", LAYERS_HOME: "/tmp/layers-shell-home" }
  const j = JSON.parse(run(fx, ["env", "--json"], { env: shell }).stdout) as {
    rows: { key: string; source: string; hides: string[] }[]
  }
  const row = (k: string) => j.rows.find(r => r.key === k)
  assert.deepEqual([row("LAYERS_KEY")?.source, row("LAYERS_KEY")?.hides], ["shell", ["workspace"]])
  const env = board(fx, shell).find(c => c.name === "env")
  assert.ok(env, "the board has an env section")
  const warn = (k: string) => env.checks.find(c => c.state === "warn" && c.label === k)
  assert.match(warn("LAYERS_KEY")?.detail ?? "", /the shell's export hides this workspace's \.env/)
  assert.match(warn("LAYERS_HOME")?.detail ?? "", /the shell's export hides the user file/)
  const text = run(fx, ["doctor"], { env: shell })
  assert.match(text.stdout, /^env — DEGRADED$/m)
  assert.match(text.stdout, /⚠ LAYERS_KEY {2}the shell's export hides this workspace's \.env/)
  assert.doesNotMatch(text.out, /from-shell-synthetic|in-dotenv-synthetic|layers-shadow-home|layers-shell-home/)
  // no shadow, no warning
  const quiet = board(fx).find(c => c.name === "env")
  assert.ok(!quiet?.checks.some(c => c.label === "LAYERS_KEY"), JSON.stringify(quiet))
})

test("cr-dt-012 p-doctor-scope-in-user-file: dt doctor warns when the user file holds a scope: workspace key, and shows the user file's path", () => {
  const fx = envFixture({
    items: {
      ...LAYERS_ITEMS,
      "layers-ws": { name: "Layers workspace key", kind: "env-var", env: "LAYERS_WS", scope: "workspace" },
    },
  })
  const clean = board(fx).find(c => c.name === "env")
  assert.ok(clean)
  assert.deepEqual(
    clean.checks.find(c => c.label === "user file"),
    { label: "user file", state: "ok", detail: "~/.config/dreamteamer/env (none yet)" }
  )
  assert.equal(clean.verdict, "READY")
  writeUserFile(fx.home, "LAYERS_WS=held-synthetic\n")
  const env = board(fx).find(c => c.name === "env")
  assert.ok(env)
  assert.equal(env.checks.find(c => c.label === "user file")?.detail, "~/.config/dreamteamer/env")
  const w = env.checks.find(c => c.label === "LAYERS_WS")
  assert.ok(w, JSON.stringify(env))
  assert.equal(w.state, "warn")
  assert.match(
    w.detail ?? "",
    /scope: workspace, but the user file holds it — every workspace without its own value reads it/
  )
  assert.equal(w.fix, "dt env move LAYERS_WS --to workspace")
  assert.doesNotMatch(JSON.stringify(env), /held-synthetic/)
})

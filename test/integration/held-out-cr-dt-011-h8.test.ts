// rnd/tests/dreamteamer/cr-dt-011-h8-surface-budget-counted — held-out, written by the test stage.
// In a scratch copy of the engine under the system temp folder (the checkout is never touched): an
// eleventh system collection, a fourth engine command and a fourth engine command-binding each make
// `node scripts/metrics.ts --check` exit non-zero naming the budget; the unmodified copy exits 0.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { ENGINE_ROOT } from "../helpers/ws.ts"
import { scratch } from "./held-out-cr-dt-011-lib.ts"

const COPIED = [
  "scripts",
  "src",
  "bin",
  "collections",
  "skills",
  "agents",
  "commands",
  "command-bindings",
  "ui-views",
  "collection-templates",
  "system",
  "metrics.json",
  "package.json",
]

const copy = (): string => {
  const dir = fs.mkdtempSync(path.join(scratch, "engine-copy-"))
  for (const p of COPIED) {
    const from = path.join(ENGINE_ROOT, p)
    if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, p), { recursive: true })
  }
  return dir
}
const check = (dir: string) => {
  const r = spawnSync(process.execPath, [path.join(dir, "scripts", "metrics.ts"), "--check"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 60_000,
    killSignal: "SIGKILL",
  })
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") }
}

test("cr-dt-011 h8-surface-budget-counted: one more system collection, engine command or engine binding fails the metrics check", () => {
  const clean = check(copy())
  assert.equal(clean.code, 0, `the unmodified copy:\n${clean.out}`)

  const cases: [string, string, string, string][] = [
    [
      "surface.collections",
      "collections/extra-kind.collection.yaml",
      "name: extra-kind\ndescription: synthetic\nfields:\n  name:\n    type: string\n",
      "an eleventh system collection",
    ],
    [
      "surface.commands",
      "commands/setup/extra.command.md",
      "---\nname: extra\ndescription: synthetic\n---\nSynthetic.\n",
      "a fourth engine command",
    ],
    [
      "surface.command-bindings",
      "command-bindings/extra--env-setup-items.command-binding.yaml",
      "command: commands/setup/run\ncollection: collections/env-setup-items\nscope: collection\n",
      "a fourth engine command-binding",
    ],
  ]
  for (const [budget, file, text, what] of cases) {
    const dir = copy()
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
    const r = check(dir)
    assert.notEqual(r.code, 0, `${what} passed the metrics check:\n${r.out}`)
    assert.match(
      r.out,
      new RegExp(`✖ ${budget.replace(".", "\\.")}\\s`),
      `${what}: the failure names ${budget}\n${r.out}`
    )
  }
})

// The release path's two workflows (cr-release-002): the release does not run the suite again on a commit ci.yml
// already passed on main, and a pull request does not wait on the informational Windows suite. Read as YAML, so the
// assertions are about the steps GitHub runs, not about the comments beside them.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "yaml"

type Step = { name?: string; id?: string; if?: string; run?: string; uses?: string }
type Workflow = { permissions?: Record<string, string>; jobs: Record<string, { steps: Step[] }> }

const ROOT = join(import.meta.dirname, "..", "..")
const read = (name: string): Workflow => parse(readFileSync(join(ROOT, ".github", "workflows", name), "utf8"))

test("release.yml: the gates ci.yml runs are skipped only when ci.yml passed on this commit on main", () => {
  const wf = read("release.yml")
  assert.equal(wf.permissions?.["actions"], "read")
  const steps = wf.jobs["publish"]!.steps
  const ask = steps.findIndex(s => s.id === "ci")
  assert.ok(ask >= 0, "a step with id ci asks whether ci.yml passed")
  assert.match(
    steps[ask]!.run!,
    /actions\/workflows\/ci\.yml\/runs\?head_sha=\$sha&branch=main&event=push&status=success/
  )
  // a failing question falls back to running every gate: the count defaults to 0, never to a pass
  assert.match(steps[ask]!.run!, /\|\| echo 0/)
  const skipped = ["layer direction", "size budgets", "types", "lint", "format", "tests"]
  for (const name of skipped) {
    const at = steps.findIndex(s => s.name === name)
    assert.ok(at > ask, `${name} comes after the question`)
    assert.equal(steps[at]!.if, "steps.ci.outputs.passed != 'true'", name)
  }
  for (const s of steps) {
    if (s.name && skipped.includes(s.name)) continue
    assert.equal(s.if, undefined, `${s.name ?? s.uses} always runs`)
  }
  const names = steps.map(s => s.name)
  for (const always of [
    "the tag must point at a commit on main",
    "tag must match package.json version",
    "first-run smoke",
    "publish",
  ])
    assert.ok(names.includes(always), always)
  assert.ok(names.some(n => n?.startsWith("leak gate")))
})

test("ci.yml: the informational Windows suite runs on a push, never holding a pull request open", () => {
  const steps = read("ci.yml").jobs["windows"]!.steps
  const suite = steps.find(s => s.name === "suite (informational)")!
  assert.equal(suite.if, "github.event_name == 'push'")
  const gates = steps.filter(s => s.name && s.name !== "suite (informational)")
  for (const s of gates) assert.equal(s.if, undefined, `${s.name} still runs on a pull request`)
})

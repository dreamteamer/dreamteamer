// rnd/tests/dreamteamer/cr-dt-011-h2-inspect-failures — held-out, written by the test stage.
// Three bad units (an inspect that throws, one that blocks past any reasonable inspect timeout, one that
// reports one check id twice with different statuses) and a healthy one. Each verb returns within a
// bound; the bad units' items read no evidence or blocked, never ready, and every verb agrees; the
// healthy unit's item keeps its real state.
import { test } from "node:test"
import assert from "node:assert/strict"
import { workspace, git } from "../helpers/ws.ts"
import {
  run,
  install,
  writeItem,
  extensionEntry,
  setupStatusOf,
  doctorBlock,
  statusLine,
} from "./held-out-cr-dt-011-lib.ts"

/** How long the hanging inspect blocks, and the most any verb may take: "the timeout plus a margin". */
const HANG_MS = 15_000
const BOUND_MS = 10_000

const units = `[
  { id: "ho-throws", version: 1, inputs: [], inspect: () => { throw new Error("synthetic inspect failure") }, plan: () => ({ actions: [] }), apply: () => ({ ok: true, changed: [] }) },
  { id: "ho-hangs", version: 1, inputs: [], inspect: () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${HANG_MS}); return { checks: [{ id: "ho-hangs.x", status: "ready", title: "hangs", detail: "late", evidence: { at: "2026-01-01T00:00:00.000Z" } }] } }, plan: () => ({ actions: [] }), apply: () => ({ ok: true, changed: [] }) },
  { id: "ho-dup", version: 1, inputs: [], inspect: () => ({ checks: [{ id: "ho-dup.x", status: "ready", title: "dup", detail: "first", evidence: { at: "2026-01-01T00:00:00.000Z" } }, { id: "ho-dup.x", status: "blocked", title: "dup", detail: "second" }] }), plan: () => ({ actions: [] }), apply: () => ({ ok: true, changed: [] }) },
  { id: "ho-ok", version: 1, inputs: [], inspect: () => ({ checks: [{ id: "ho-ok.x", status: "ready", title: "ok", detail: "fine", evidence: { at: "2026-01-01T00:00:00.000Z" } }] }), plan: () => ({ actions: [] }), apply: () => ({ ok: true, changed: [] }) }
]`

const BAD = { "flaky/throws-item": "ho-throws", "flaky/hangs-item": "ho-hangs", "flaky/dup-item": "ho-dup" }
const OK = "flaky/ok-item"

test("cr-dt-011 h2-inspect-failures: a throwing, hanging or duplicate-reporting inspect degrades only its own items, never ready, the same in every verb", () => {
  const f = workspace({ compile: false })
  const dir = install(
    f.root,
    "@synthetic/flaky",
    { type: "module", files: ["entry.js", "env-setup-items"], dreamteamer: { extension: "./entry.js" } },
    { "entry.js": extensionEntry(units) }
  )
  for (const [id, u] of Object.entries({ ...BAD, [OK]: "ho-ok" }))
    writeItem(dir, id.split("/")[1], { name: id.split("/")[1], kind: "cache", unit: u, check: `${u}.x` })
  const c = run(f.root, ["compile"], {}, 120_000)
  assert.equal(c.code, 0, c.stdout + c.stderr)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: flaky"])

  const slow: string[] = []
  const timed = <T extends { ms: number; code: number | null; stderr: string }>(what: string, r: T): T => {
    if (r.ms > BOUND_MS) slow.push(`${what} took ${r.ms} ms`)
    assert.equal(r.code, 0, `${what}: exit ${r.code}\n${r.stderr}`)
    return r
  }

  const list = timed("dt list env-setup-items --json", run(f.root, ["list", "env-setup-items", "--json"], {}, 120_000))
  const byId = Object.fromEntries(JSON.parse(list.stdout).map(x => [x.id, x]))
  const ss = timed("setupStatus", setupStatusOf(f.root, {}, 120_000))
  const ssBy = Object.fromEntries(JSON.parse(ss.stdout).items.map(x => [x.id, x]))
  const doctor = timed("dt doctor", run(f.root, ["doctor"], {}, 120_000))
  const status = timed("dt status", run(f.root, ["status"], {}, 120_000))
  const next = Object.fromEntries(
    Object.keys({ ...BAD, [OK]: 1 }).map(id => {
      const r = timed(
        `dt next env-setup-items/${id} --json`,
        run(f.root, ["next", `env-setup-items/${id}`, "--json"], {}, 120_000)
      )
      return [id, JSON.parse(r.stdout).commands.find(x => x.name === "setup/run")]
    })
  )

  const wrong: string[] = []
  for (const [id, u] of Object.entries(BAD)) {
    const name = id.split("/")[1]
    const states = { list: byId[id]?.state, setupStatus: ssBy[id]?.state }
    for (const [verb, st] of Object.entries(states))
      if (!["no-evidence", "blocked"].includes(st)) wrong.push(`${id}: ${verb} reads ${st} (${byId[id]?.detail})`)
    if (!new RegExp(u).test(`${byId[id]?.detail ?? ""}`) && byId[id]?.state !== "no-evidence")
      wrong.push(`${id}: its detail does not name unit ${u}: ${byId[id]?.detail}`)
    const heading = doctorBlock(doctor.stdout, u).split("\n")[0]
    if (!heading) wrong.push(`${id}: dt doctor shows no block for ${u}`)
    else if (/READY/.test(heading)) wrong.push(`${id}: dt doctor reads ${u} ${heading}`)
    void name
    if (/^ {2}\S+\s+ready\b/.test(statusLine(status.stdout, u))) wrong.push(`${id}: dt status folds ${u} to ready`)
    if ((next[id]?.done ?? []).includes(id)) wrong.push(`${id}: dt next reads /setup:run done, as on a ready item`)
  }
  // the healthy unit keeps its real state
  if (byId[OK]?.state !== "ready") wrong.push(`${OK}: dt list reads ${byId[OK]?.state}, not its unit's ready`)
  if (ssBy[OK]?.state !== "ready") wrong.push(`${OK}: setupStatus reads ${ssBy[OK]?.state}`)

  assert.deepEqual([...slow, ...wrong], [], `doctor:\n${doctor.stdout}\nstatus:\n${status.stdout}`)
})

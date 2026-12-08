// How an item's state is computed (cr-dt-011): a named unit check gives its status and evidence, a
// check the unit does not report reads no evidence, an item with neither probe nor check reads
// declared, an os or arch that excludes this machine reads not needed here — and none of the three
// ever reads ready without evidence. Pure: the probes' results are handed in.
import { test } from "node:test"
import assert from "node:assert/strict"
import { evaluate, asCheck } from "../../src/setup/items/evaluate.ts"
import { probe } from "../../src/setup/items/probe.ts"
import { fold } from "../../src/setup/fold.ts"

const here = { os: "linux", arch: "x64", root: "/ws", home: "/home/t" }
// a built record: one module, one unit; a key item carries env, as compile writes it
const item = (name: string, fields: Record<string, unknown>) => ({
  id: name,
  modules: ["@acme/kit"],
  units: ["kit"],
  unit: "kit",
  fields: { name, ...fields },
})
const STATUSES = ["ready", "configured", "unverified", "missing", "blocked"]

test("cr-dt-011 line 7: a check the unit does not report reads no evidence, no probe and no check reads declared, never ready", () => {
  const named = item("model", { kind: "cache", check: "kit.model" })
  const bare = item("weights", { kind: "cache" })
  for (const status of STATUSES) {
    const checks = [{ id: "kit.other", status, detail: "another row" }]
    assert.equal(evaluate(named, checks, new Map(), here).state, "no-evidence", status)
    assert.match(evaluate(named, checks, new Map(), here).detail, /unit kit reports no check kit\.model/)
    assert.equal(evaluate(bare, checks, new Map(), here).state, "declared", status)
    assert.match(evaluate(bare, checks, new Map(), here).detail, /nothing checks this/)
  }
  // neither reads ready in a unit's fold either
  for (const ev of [evaluate(named, [], new Map(), here), evaluate(bare, [], new Map(), here)])
    assert.notEqual(fold([asCheck(named, ev)]).state, "ready")
  // the named check, when reported, gives its status, detail and evidence
  const reported = evaluate(
    named,
    [{ id: "kit.model", status: "ready", detail: "3 files", evidence: { at: "2026-12-01" } }],
    new Map(),
    here
  )
  assert.deepEqual([reported.state, reported.detail, reported.verified], ["ready", "3 files", "2026-12-01"])
  // an os that excludes this machine
  assert.equal(
    evaluate(item("grant", { kind: "permission", os: ["darwin"] }), [], new Map(), here).state,
    "not-needed-here"
  )
  assert.equal(evaluate(item("gpu", { kind: "cache", arch: ["arm64"] }), [], new Map(), here).state, "not-needed-here")
})

test("cr-dt-011 A5: an env-var value outside its values never reads ready", () => {
  const lang = item("language", { kind: "env-var", env: "KIT_LANGUAGE", values: ["auto", "he", "en"] })
  const at = (value?: string) => {
    const p = probe(lang, value === undefined ? {} : { KIT_LANGUAGE: value }, here)
    return evaluate(lang, [], new Map([[lang.id, p]]), here)
  }
  assert.equal(at("he").state, "ready")
  assert.equal(at("fr").state, "blocked")
  // the detail never carries the value (ESI D5, revised): set, or not one of the allowed values
  assert.equal(at("fr").detail, "not one of the allowed values")
  assert.equal(at("he").detail, "set")
  assert.equal(at(undefined).state, "missing")
  assert.equal(at("").state, "missing", "empty is unset")
  const secret = item("token", { kind: "env-var", env: "KIT_TOKEN", values: ["a"], secret: true })
  assert.doesNotMatch(
    probe(secret, { KIT_TOKEN: "hunter2" }, here).detail,
    /hunter2/,
    "a secret's value is never printed"
  )
})

test("cr-dt-011 optional default: an unset optional item with a default reads ready, and its unit's fold does not count it missing", () => {
  const lang = item("language", {
    kind: "env-var",
    env: "KIT_LANGUAGE",
    needed: "optional",
    default: "auto",
    values: ["auto", "he"],
  })
  const ev = evaluate(lang, [], new Map([[lang.id, probe(lang, {}, here)]]), here)
  assert.equal(ev.state, "ready")
  assert.equal(ev.detail, "unset; falls back to auto")
  const unit = [{ id: "kit.home", status: "configured", detail: "set" }]
  assert.deepEqual(fold([...unit, asCheck(lang, ev)]), fold(unit), "the fold is unchanged by the item")
  // required, or optional without a default: missing when unset
  for (const fields of [{ needed: "required", default: "auto" }, { needed: "optional" }]) {
    const other = item("language", { kind: "env-var", env: "KIT_LANGUAGE", ...fields })
    assert.equal(probe(other, {}, here).status, "missing", JSON.stringify(fields))
  }
})

test("cr-dt-011 probes: a path exists and keeps its rules; a tool is on PATH", () => {
  const dir = process.cwd()
  const p = (fields: Record<string, unknown>, env: Record<string, string>) =>
    probe(item("p", fields), env, { ...here, root: "/elsewhere" })
  assert.equal(p({ kind: "path", env: "K" }, { K: dir }).status, "ready")
  assert.equal(p({ kind: "path", env: "K" }, { K: "/no/such/path/here" }).status, "missing")
  assert.equal(
    probe(item("p", { kind: "path", env: "K", outside_workspace: true }), { K: dir }, { ...here, root: dir }).status,
    "blocked"
  )
  assert.equal(p({ kind: "tool", tool: { name: "node" } }, { PATH: process.env.PATH }).status, "ready")
  assert.equal(p({ kind: "tool", tool: { name: "no-such-tool-xyz" } }, { PATH: process.env.PATH }).status, "missing")
})

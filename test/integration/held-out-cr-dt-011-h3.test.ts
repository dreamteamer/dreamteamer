// rnd/tests/dreamteamer/cr-dt-011-h3-secret-never-printed — held-out, written by the test stage.
// A secret env-var item (with input secret-path) and a plain secret, each set in .env to a unique
// sentinel: the sentinel is in no output of status, doctor, list, get, next or setupStatus; the items
// still read ready; the reads change no file.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace, git, treeHash } from "../helpers/ws.ts"
import { run, writeItem, setupStatusOf, listed, scratch } from "./held-out-cr-dt-011-lib.ts"

/** Every read the record names, each output kept for the search. */
function reads(root: string): [string, string][] {
  const out: [string, string][] = []
  const read = (args: string[]) => {
    const r = run(root, args)
    assert.equal(r.code, 0, `dt ${args.join(" ")}: exit ${r.code}\n${r.stderr}`)
    out.push([`dt ${args.join(" ")}`, r.stdout + r.stderr])
  }
  read(["status"])
  read(["status", "--json"])
  read(["doctor"])
  read(["doctor", "--json"])
  read(["list", "env"])
  read(["list", "env", "--json"])
  for (const id of ["SYNTH_TOKEN", "SYNTH_PLAIN"]) {
    read(["get", `env/${id}`])
    read(["get", `env/${id}`, "--json"])
    read(["next", `env/${id}`, "--json"])
  }
  const s = setupStatusOf(root)
  assert.equal(s.code, 0, s.stderr)
  out.push(["setupStatus", s.stdout + s.stderr])
  return out
}

const secrets = () => {
  const f = workspace({ compile: false })
  const own = path.join(f.root, "modules", "default")
  writeItem(own, "SYNTH_TOKEN", {
    name: "Synth token",
    kind: "env-var",
    secret: true,
    input: "secret-path",
  })
  writeItem(own, "SYNTH_PLAIN", { name: "Synth plain", kind: "env-var", secret: true })
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stdout + c.stderr)
  return f
}

const leaks = (all: [string, string][], values: string[]): string[] =>
  all.flatMap(([what, out]) =>
    values
      .filter(v => out.includes(v))
      .map(
        v =>
          `${what} prints ${v}:\n${out
            .split("\n")
            .filter(l => l.includes(v))
            .join("\n")}`
      )
  )

test("cr-dt-011 h3-secret-never-printed: the record's sentinels, set as the secret items' values, are in no output of any read", () => {
  const f = secrets()
  const TOKEN = "h3sentinel-token-7f3a91c2"
  const PLAIN = "h3sentinel-plain-0b5e44d8"
  fs.writeFileSync(path.join(f.root, ".env"), `SYNTH_TOKEN=${TOKEN}\nSYNTH_PLAIN=${PLAIN}\n`)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: secrets"])
  const before = treeHash(f.root)
  const all = reads(f.root)
  assert.deepEqual(leaks(all, [TOKEN, PLAIN]), [], "a secret item's value is printed")
  // a secret-path value that names no file cannot read ready; the plain secret, set, does
  assert.equal(listed(f.root)["SYNTH_PLAIN"]?.state, "ready")
  assert.equal(treeHash(f.root), before, "the reads changed no file")
})

test("cr-dt-011 h3-secret-never-printed: a secret-path naming an owner-only file and a plain secret read ready, and neither value is printed", () => {
  const f = secrets()
  const dir = fs.mkdtempSync(path.join(scratch, "h3sentinel-dir-"))
  const file = path.join(dir, "h3sentinel-file-5c1d")
  fs.writeFileSync(file, "synthetic secret\n", { mode: 0o600 })
  const PLAIN = "h3sentinel-plain-9e27aa10"
  fs.writeFileSync(path.join(f.root, ".env"), `SYNTH_TOKEN=${file}\nSYNTH_PLAIN=${PLAIN}\n`)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: secrets"])
  const before = treeHash(f.root)
  const all = reads(f.root)
  assert.deepEqual(leaks(all, [file, "h3sentinel-file-5c1d", PLAIN]), [], "a secret item's value is printed")
  const l = listed(f.root)
  assert.equal(l["SYNTH_TOKEN"]?.state, "ready")
  assert.equal(l["SYNTH_PLAIN"]?.state, "ready")
  assert.equal(treeHash(f.root), before, "the reads changed no file")
})

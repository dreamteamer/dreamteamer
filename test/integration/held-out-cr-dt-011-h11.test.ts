// rnd/tests/dreamteamer/cr-dt-011-h11-old-folder — held-out, written by the plan review.
// An item still under `env-setup-items/` is refused with a message naming `env-items`, and ships
// nothing: in an installed package (old folder, old suffix), in the workspace's own module (old folder,
// new file name), and in a package that ships `env-items/` too. The refusal never offers to ignore the
// old folder, which would leave a module built for the old name shipping nothing.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace, git } from "../helpers/ws.ts"
import { run, install, writeItem, listed } from "./held-out-cr-dt-011-lib.ts"
import { dump } from "../../src/lib/yaml.ts"

const oldItem = (dir: string, file: string, fields: Record<string, unknown>): void => {
  fs.mkdirSync(path.join(dir, "env-setup-items"), { recursive: true })
  fs.writeFileSync(path.join(dir, "env-setup-items", file), dump(fields))
}

/** A workspace compiled clean once, so a refused compile has a last good runtime to keep. */
const clean = () => {
  const f = workspace({ compile: false })
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stdout + c.stderr)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "--allow-empty", "-qm", "fixture: clean"])
  return f
}

const refused = (root: string, what: string, names: RegExp): void => {
  const c = run(root, ["compile"])
  const said = c.stdout + c.stderr
  assert.notEqual(c.code, 0, `${what} compiled, its items silently left out:\n${said}`)
  assert.match(said, /env-setup-items/, `the refusal names the old folder:\n${said}`)
  assert.match(said, /env-items/, `the refusal names the new folder:\n${said}`)
  assert.match(said, names, `the refusal names the owner:\n${said}`)
  // the generic unknown-folder refusal's fix, ignoring the folder, would ship nothing: never offered here
  assert.doesNotMatch(
    said,
    /"ignore":\s*\[\s*"env-setup-items"/,
    `the refusal offers to ignore the old folder:\n${said}`
  )
}

test("cr-dt-011 h11-old-folder: an installed package with its items under env-setup-items/ is refused naming env-items, and ships nothing", () => {
  const f = clean()
  const dir = install(f.root, "@synthetic/oldfolder", { type: "module", files: ["env-setup-items"], dreamteamer: {} })
  oldItem(dir, "old-key.env-setup-item.yaml", { name: "Old key", kind: "env-var", env: "H11_OLD_KEY" })
  refused(f.root, "a package under env-setup-items/", /oldfolder/)
  const l = listed(f.root)
  assert.deepEqual(
    Object.values(l).map(x => x.name),
    [],
    `nothing shipped: ${Object.keys(l).join(", ")}`
  )
})

test("cr-dt-011 h11-old-folder: the workspace's own module with an item under env-setup-items/ is refused naming env-items", () => {
  const f = clean()
  oldItem(path.join(f.root, "modules", "default"), "H11_OWN.item.yaml", { name: "Own key", kind: "env-var" })
  refused(f.root, "the workspace's own module under env-setup-items/", /default|modules\/default/)
  assert.deepEqual(Object.keys(listed(f.root)), [], "nothing shipped")
})

test("cr-dt-011 h11-old-folder: a package that ships env-items/ and still has env-setup-items/ is refused, not half-shipped", () => {
  const f = clean()
  const dir = install(f.root, "@synthetic/halfmoved", {
    type: "module",
    files: ["env-items", "env-setup-items"],
    dreamteamer: {},
  })
  writeItem(dir, "H11_NEW", { name: "New key", kind: "env-var" })
  oldItem(dir, "left-behind.env-setup-item.yaml", { name: "Left behind", kind: "tool", tool: { name: "h11-absent" } })
  refused(f.root, "a package with both folders", /halfmoved/)
  assert.deepEqual(Object.keys(listed(f.root)), [], "the refused compile kept the last good runtime, with no item")
})

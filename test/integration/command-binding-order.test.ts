// Tier 2 — a command-binding's `order`, through a real compile and `dt next`.
//
// The commands bound to a collection list in the order a person takes them, not the order of their names:
// a binding's `order` places it, lowest first, across both scopes. A binding with none follows, as before:
// record commands, then collection commands, each by name. Invented names only — this engine is published.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace, simpleCollection, dt, WS_MODULE } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"

/** A `memos` collection with one command per name, each bound as `bindings[name]` says. */
function memos(bindings: Record<string, { scope: string; order?: unknown }>, compiles = true) {
  const w = workspace({ compile: false, collections: { memos: simpleCollection() } })
  const mod = path.join(w.root, "modules", WS_MODULE)
  fs.mkdirSync(path.join(mod, "commands"), { recursive: true })
  fs.mkdirSync(path.join(mod, "command-bindings"), { recursive: true })
  for (const [name, b] of Object.entries(bindings)) {
    fs.writeFileSync(
      path.join(mod, "commands", `${name}.command.md`),
      `---\nname: ${name}\ndescription: ${name} a memo.\n---\nDo it.\n`
    )
    fs.writeFileSync(
      path.join(mod, "command-bindings", `${name}--memos.command-binding.yaml`),
      dump({ command: `commands/${name}`, collection: "collections/memos", ...b })
    )
  }
  if (compiles) assert.equal(dt(w.root, "compile").code, 0)
  return w
}
const listed = (root: string) =>
  JSON.parse(dt(root, "next", "memos", "--json").stdout).commands.map((c: { name: string }) => c.name)

describe("a command-binding's order", () => {
  test("places the commands lowest first, across scopes, whatever their names", () => {
    const w = memos({
      "memos-analyze": { scope: "record", order: 5 },
      "memos-summarize": { scope: "record", order: 4 },
      "memos-transcribe": { scope: "record", order: 3 },
      "memos-sync-phone": { scope: "collection", order: 2 },
      "memos-sync": { scope: "collection", order: 1 },
    })
    assert.deepEqual(listed(w.root), [
      "memos-sync",
      "memos-sync-phone",
      "memos-transcribe",
      "memos-summarize",
      "memos-analyze",
    ])
    assert.equal(dt(w.root, "check").code, 0, "a binding that carries an order passes check")
  })

  test("a binding with no order follows the ordered ones: record commands, then collection commands, by name", () => {
    const w = memos({
      "memos-sync": { scope: "collection" },
      "memos-zip": { scope: "record" },
      "memos-archive": { scope: "record" },
      "memos-transcribe": { scope: "record", order: 2 },
      "memos-import": { scope: "collection", order: 1 },
    })
    assert.deepEqual(listed(w.root), ["memos-import", "memos-transcribe", "memos-archive", "memos-zip", "memos-sync"])
  })

  test("with no order anywhere the list is what it always was", () => {
    const w = memos({
      "memos-sync": { scope: "collection" },
      "memos-transcribe": { scope: "record" },
      "memos-analyze": { scope: "record" },
    })
    assert.deepEqual(listed(w.root), ["memos-analyze", "memos-transcribe", "memos-sync"])
  })

  test("two bindings with the same order fall back to the rule between them", () => {
    const w = memos({
      "memos-b": { scope: "record", order: 1 },
      "memos-a": { scope: "record", order: 1 },
      "memos-all": { scope: "collection", order: 1 },
    })
    assert.deepEqual(listed(w.root), ["memos-a", "memos-b", "memos-all"])
  })

  test("an order that is not a number is refused at compile, naming the file and the key", () => {
    const w = memos({ "memos-sync": { scope: "collection", order: "first" } }, false)
    const res = dt(w.root, "compile")
    assert.notEqual(res.code, 0)
    assert.match(`${res.stdout}${res.stderr}`, /memos-sync--memos\.command-binding\.yaml: `order` is a number/)
  })
})

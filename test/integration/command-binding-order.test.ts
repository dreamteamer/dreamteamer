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

  test("zero and a negative number are orders like any other", () => {
    const w = memos({
      "memos-last": { scope: "record", order: 1 },
      "memos-first": { scope: "collection", order: -5 },
      "memos-second": { scope: "record", order: 0 },
    })
    assert.deepEqual(listed(w.root), ["memos-first", "memos-second", "memos-last"])
  })

  test("dt set writes the order as a number, clears it with an empty value, and refuses a word", () => {
    const w = memos({ "memos-analyze": { scope: "record" }, "memos-transcribe": { scope: "record" } })
    const file = path.join(
      w.root,
      "modules",
      WS_MODULE,
      "command-bindings",
      "memos-transcribe--memos.command-binding.yaml"
    )
    assert.deepEqual(listed(w.root), ["memos-analyze", "memos-transcribe"])

    const set = dt(w.root, "set", "command-bindings/memos-transcribe--memos", "order=10")
    assert.equal(set.code, 0, `${set.stdout}${set.stderr}`)
    assert.match(fs.readFileSync(file, "utf8"), /^order: 10$/m, "a number, not the string the command line carried")
    assert.equal(dt(w.root, "check").code, 0)
    assert.deepEqual(listed(w.root), ["memos-transcribe", "memos-analyze"])

    const word = dt(w.root, "set", "command-bindings/memos-transcribe--memos", "order=first")
    assert.notEqual(word.code, 0)
    assert.match(`${word.stdout}${word.stderr}`, /"order" of command-bindings takes a number — got "first"/)
    assert.match(fs.readFileSync(file, "utf8"), /^order: 10$/m, "a refused value writes nothing")

    assert.equal(dt(w.root, "set", "command-bindings/memos-transcribe--memos", "order=").code, 0)
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), /^order:/m)
    assert.deepEqual(listed(w.root), ["memos-analyze", "memos-transcribe"])
  })

  test("an order that is not a finite number is refused at compile", () => {
    for (const bad of [".inf", ".nan"]) {
      const w = memos({ "memos-sync": { scope: "collection" } }, false)
      const file = path.join(w.root, "modules", WS_MODULE, "command-bindings", "memos-sync--memos.command-binding.yaml")
      fs.appendFileSync(file, `order: ${bad}\n`)
      const res = dt(w.root, "compile")
      assert.notEqual(res.code, 0, bad)
      assert.match(`${res.stdout}${res.stderr}`, /`order` is a number/, bad)
    }
  })

  test("an order that is not a number is refused at compile, naming the file and the key", () => {
    const w = memos({ "memos-sync": { scope: "collection", order: "first" } }, false)
    const res = dt(w.root, "compile")
    assert.notEqual(res.code, 0)
    assert.match(`${res.stdout}${res.stderr}`, /memos-sync--memos\.command-binding\.yaml: `order` is a number/)
  })
})

// A collection command's invocation is what a person copies and runs. The collection's name is in it only when
// the command could not otherwise know where to write: when it is bound to more than one collection.
describe("a collection command's invocation", () => {
  const invocations = (root: string, collection: string) =>
    Object.fromEntries(
      JSON.parse(dt(root, "next", collection, "--json").stdout).commands.map(
        (c: { name: string; invocation: string | null }) => [c.name, c.invocation]
      )
    )

  test("is the bare command when the command is bound to that collection alone", () => {
    const w = memos({ "memos-sync": { scope: "collection" }, "memos-transcribe": { scope: "record" } })
    assert.equal(invocations(w.root, "memos")["memos-sync"], "/memos-sync")
    assert.match(dt(w.root, "next", "memos").stdout, /memos-sync {2}\[collection\] {2}\/memos-sync\n/)
  })

  test("carries the collection name when the command is bound to several collections", () => {
    const w = workspace({ compile: false, collections: { memos: simpleCollection(), letters: simpleCollection() } })
    const mod = path.join(w.root, "modules", WS_MODULE)
    fs.mkdirSync(path.join(mod, "commands"), { recursive: true })
    fs.mkdirSync(path.join(mod, "command-bindings"), { recursive: true })
    fs.writeFileSync(
      path.join(mod, "commands", "sync.command.md"),
      "---\nname: sync\ndescription: sync it.\n---\nDo it.\n"
    )
    for (const c of ["memos", "letters"])
      fs.writeFileSync(
        path.join(mod, "command-bindings", `sync--${c}.command-binding.yaml`),
        dump({ command: "commands/sync", collection: `collections/${c}`, scope: "collection" })
      )
    assert.equal(dt(w.root, "compile").code, 0)
    assert.equal(invocations(w.root, "memos").sync, "/sync memos")
    assert.equal(invocations(w.root, "letters").sync, "/sync letters")
  })

  test("a record command still names its records, bound to one collection or not", () => {
    const w = memos({ "memos-transcribe": { scope: "record" } })
    assert.equal(dt(w.root, "add", "memos", "First").code, 0)
    const id = JSON.parse(dt(w.root, "list", "memos", "--json").stdout)[0].id
    const out = JSON.parse(dt(w.root, "next", `memos/${id}`, "--json").stdout)
    assert.equal(out.commands[0].invocation, `/memos-transcribe memos/${id}`)
  })
})

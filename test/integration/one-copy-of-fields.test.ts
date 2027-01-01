// Tier 2 — a compiled collection file holds its fields ONCE, resolved, in `compiled.fields`; every
// reader that goes through the engine still finds the authored `fields` it always did.
import { test, describe, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { load, dump } from "../../src/lib/yaml.ts"
import { authoredFieldsOf } from "../../src/record/descriptor.ts"
import { Store } from "../../src/store/Store.ts"
import { workspace, simpleCollection, writeModule, patchModulePkg, readFile, dt, WS_MODULE } from "../helpers/ws.ts"

const fileOf = (root: string, c: string): any => load(readFile(root, `.dreamteamer/collections/${c}.collection.yaml`)!)
const files = (root: string): string[] =>
  fs
    .readdirSync(path.join(root, ".dreamteamer", "collections"), { recursive: true })
    .map(String)
    .filter(f => f.endsWith(".collection.yaml"))
/** Deep equality that also holds the ORDER of keys, which is the order a form draws. */
const sameInOrder = (a: unknown, b: unknown, msg?: string) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg)

const plain = {
  name: { type: "string", required: true, title: "Name" }, // authored with the value compile would supply
  shelf: { type: "shelves", description: "Where it stands." },
  size: { type: "object", fields: { w: { type: "number", description: "Width." } } },
  page: { type: "html" },
  notes: { type: "markdown", body: true },
}

/** plain · mixin · overlay · a binary collection that authors `ext` · a system kind that authors `created` */
function build(): ReturnType<typeof workspace> {
  const w = workspace({
    compile: false,
    collections: {
      shelves: simpleCollection(),
      boxes: { ids: { from: "{{ name | slug }}" }, fields: plain },
      scans: { storage: { format: "binary" }, fields: { ext: { type: "string", virtual: true, title: "File type" } } },
      photos: { storage: { format: "binary" }, fields: {} },
    },
  })
  const own = path.join(w.root, "modules", WS_MODULE)
  fs.mkdirSync(path.join(own, "mixins"), { recursive: true })
  fs.writeFileSync(
    path.join(own, "mixins", "origin.mixin.yaml"),
    dump({ name: "origin", description: "Where it came from.", fields: { source: { type: "string" } } })
  )
  fs.writeFileSync(
    path.join(own, "collections", "crates.collection.yaml"),
    dump({ name: "crates", mixins: ["origin"], ...simpleCollection() })
  )
  writeModule(w.root, "yard", { collections: { carts: simpleCollection() } })
  fs.writeFileSync(
    path.join(own, "collections", "carts.collection.yaml"),
    dump({ name: "carts", overlay: true, fields: { wheels: { type: "integer", description: "How many." } } })
  )
  patchModulePkg(w.root, WS_MODULE, { dependencies: ["yard"] })
  const r = dt(w.root, "compile")
  assert.equal(r.code, 0, r.stderr)
  return w
}

describe("a compiled collection holds its fields once", () => {
  let w: ReturnType<typeof build>
  before(() => {
    w = build()
  })

  test("no file has a top-level fields key; each has the resolved ones and the names compile added", () => {
    const all = files(w.root)
    assert.ok(all.length > 10)
    for (const f of all) {
      const d = fileOf(w.root, f.replace(".collection.yaml", ""))
      assert.equal("fields" in d, false, `${f} has a top-level fields`)
      assert.ok(d.compiled.fields && d.compiled.defaults, f)
      assert.ok(Array.isArray(d.compiled.injected), f)
    }
    assert.deepEqual(fileOf(w.root, "boxes").compiled.injected, ["id", "created", "last_modified"])
    assert.deepEqual(fileOf(w.root, "photos").compiled.injected.sort(), [
      "bytes",
      "created",
      "ext",
      "id",
      "last_modified",
    ])
  })

  test("authoredFieldsOf gives back what the author wrote, in the author's order", () => {
    const authored = (c: string) => authoredFieldsOf(fileOf(w.root, c))
    sameInOrder(authored("boxes"), plain)
    // a supplied title, on_delete and maxLength are on the resolved field and not on the authored one
    const { shelf, page } = fileOf(w.root, "boxes").compiled.fields
    assert.deepEqual([shelf.title, shelf.on_delete, typeof page.maxLength], ["Shelf", "restrict", "number"])
    assert.deepEqual(Object.keys(authored("crates")).sort(), ["name", "notes", "source"])
    assert.deepEqual(authored("carts").wheels, { type: "integer", description: "How many." })
    assert.deepEqual(authored("scans"), { ext: { type: "string", virtual: true, title: "File type" } })
    assert.deepEqual(authored("photos"), {})
  })

  test("a system kind that authors `created` gets it back", () => {
    const d = structuredClone(fileOf(w.root, "skills"))
    assert.deepEqual(d.compiled.injected, ["id", "last_modified"])
    d.compiled.fields.created = { type: "date" }
    assert.deepEqual(authoredFieldsOf(d).created, { type: "date" })
  })

  test("the store, get --json and every row of list --json carry the authored fields", () => {
    const store = new Store(w.ws)
    const rows = JSON.parse(dt(w.root, "list", "collections", "--json").stdout)
    for (const c of ["shelves", "boxes", "crates", "carts", "scans", "skills"]) {
      const want = authoredFieldsOf(fileOf(w.root, c))
      sameInOrder(store.descriptor(c).fields, want, `store.descriptor(${c})`)
      sameInOrder(JSON.parse(dt(w.root, "get", `collections/${c}`, "--json").stdout).fields, want, `get ${c}`)
      sameInOrder(rows.find((r: any) => r.name === c).fields, want, `list row ${c}`)
    }
    // the key keeps its place before what an author writes after it
    const keys = Object.keys(store.descriptor("boxes"))
    assert.ok(keys.indexOf("fields") < keys.indexOf("compiled"))
  })

  test("a runtime an older engine wrote answers the same before any compile", () => {
    const old = path.join(w.root, ".dreamteamer", "collections", "boxes.collection.yaml")
    const now = fs.readFileSync(old, "utf8")
    const d = load<any>(now)
    const { injected: _, ...compiled } = d.compiled
    fs.writeFileSync(old, dump({ ...d, fields: plain, compiled }, { noRefs: true }))
    try {
      sameInOrder(new Store(w.ws).descriptor("boxes").fields, plain)
      sameInOrder(JSON.parse(dt(w.root, "get", "collections/boxes", "--json").stdout).fields, plain)
      assert.equal(dt(w.root, "add", "boxes", "Tall one").code, 0)
    } finally {
      fs.writeFileSync(old, now)
    }
  })

  test("an extension's analyze sees them in draft.descriptors and through draft.parse", () => {
    const dir = path.join(w.root, "node_modules", "probe-reader")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "probe-reader", version: "1.0.0", type: "module", dreamteamer: { extension: "./ext.js" } })
    )
    fs.writeFileSync(
      path.join(dir, "ext.js"),
      `export const apiVersion = 1
export default () => ({ analyze(draft) {
  const seen = d => Object.keys(d.fields ?? {}).join(",")
  return { notes: ["seen " + seen(draft.descriptors.get("boxes")) + " | " + seen(draft.parse("collections/boxes.collection.yaml"))] }
} })\n`
    )
    const file = path.join(w.root, "package.json")
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"))
    pkg.dependencies["probe-reader"] = "1.0.0"
    fs.writeFileSync(file, JSON.stringify(pkg, null, "\t"))
    const r = dt(w.root, "compile")
    assert.equal(r.code, 0, r.stderr)
    const names = Object.keys(plain).join(",")
    assert.ok((r.stdout + r.stderr).includes(`seen ${names} | ${names}`), r.stdout + r.stderr)
  })
})

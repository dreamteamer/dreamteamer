// The workspace has the final word over what it installed. A collection or a view refined both by an
// installed package's overlay and by the workspace module's own: the workspace's applies last. A list
// sort saved from an app into the workspace module (setCollectionScalars, the write `dt set` and the
// apps share) lost to the package's overlay, because overlays applied in discovery order — inline
// modules before packages — so the save said it saved and the list did not change.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace, compileQuietly, readFile } from "../helpers/ws.ts"
import { setCollectionScalars } from "../../src/collections/setCollectionScalars.ts"
import { overlayOrder } from "../../src/compile/lib/mergeOverlays.ts"
import { load, dump } from "../../src/lib/yaml.ts"
import { Store } from "../../src/store/Store.ts"

const DOCTORS = {
  ids: { from: "{{ name | slug }}" },
  fields: { name: { type: "string", required: true }, city: { type: "string" } },
  display: { list: { columns: ["name", "city"], sort: "name" } },
}
const VIEW = {
  route: "/clinic/doctors",
  scope: "collection",
  collection: "collections/doctors",
  display: { list: { layout: "table", columns: ["name", "city"], sort: "name" } },
}

/** Write a package under node_modules and add it to the workspace's dependencies. */
function installPackage(root: string, name: string, files: Record<string, unknown>, deps: string[] = []) {
  const dir = path.join(root, "node_modules", ...name.split("/"))
  for (const [file, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), dump(body))
  }
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name, dreamteamer: deps.length ? { dependencies: deps } : {} }, null, "\t")
  )
  const pkgPath = path.join(root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"))
  pkg.dependencies = { ...pkg.dependencies, [name]: "*" }
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, "\t"))
  return pkg
}

/**
 * `@acme/clinic` ships `doctors` and a view of it; `@acme/extras`, which depends on it, overlays both with a sort of
 * its own (`-city`). The workspace module sorts by `city`.
 */
function withTwoPackages() {
  const ws = workspace({ compile: false })
  installPackage(ws.root, "@acme/clinic", {
    "collections/doctors.collection.yaml": { name: "doctors", ...DOCTORS },
    "ui-views/clinic-doctors.ui-view.yaml": VIEW,
  })
  ws.ws.pkg = installPackage(
    ws.root,
    "@acme/extras",
    {
      "collections/doctors.collection.yaml": {
        name: "doctors",
        overlay: true,
        fields: {},
        display: { list: { sort: "-city" } },
      },
      "ui-views/clinic-doctors.ui-view.yaml": { overlay: true, display: { list: { sort: "-city" } } },
    },
    ["@acme/clinic"]
  )
  ws.git(["add", "-A"])
  ws.git(["commit", "-qm", "fixture: two packages"])
  return ws
}

const compile = (ws: any) => {
  const out = compileQuietly(ws.ws)
  assert.equal(out.code, 0, out.stdout.join("\n"))
}
const compiledSort = (ws: any) =>
  load<any>(readFile(ws.root, ".dreamteamer/collections/doctors.collection.yaml")).display.list.sort
const compiledViewSort = (ws: any) =>
  load<any>(readFile(ws.root, ".dreamteamer/ui-views/clinic-doctors.ui-view.yaml")).display.list.sort

describe("the workspace's overlay applies after every package's", () => {
  test("the order: packages first, the workspace's other modules next, the workspace module last", () => {
    const channelOf = new Map([
      ["@acme/extras", "npm"],
      ["default", "inline"],
      ["hq", "inline"],
    ])
    const order = overlayOrder(
      [{ moduleName: "default" }, { moduleName: "hq" }, { moduleName: "@acme/extras" }],
      channelOf,
      "default"
    )
    assert.deepEqual(
      order.map(o => o.moduleName),
      ["@acme/extras", "hq", "default"]
    )
  })

  test("a package's overlay alone still refines the package's collection", () => {
    const ws = withTwoPackages()
    compile(ws)
    assert.equal(compiledSort(ws), "-city")
    assert.equal(compiledViewSort(ws), "-city")
  })

  test("a list sort saved into the workspace module wins over a package's overlay of the same collection", () => {
    const ws = withTwoPackages()
    compile(ws)
    // the write `dt set collections/doctors display.list.sort=city` and the apps' Save make: an overlay in the
    // workspace module
    setCollectionScalars(ws.ws, new Store(ws.ws), "doctors", { "display.list.sort": "city" })
    compile(ws)
    assert.equal(compiledSort(ws), "city", "the workspace's sort, not the package overlay's")
  })

  test("a view overlay in the workspace module wins over a package's overlay of the same view", () => {
    const ws = withTwoPackages()
    fs.mkdirSync(path.join(ws.root, "modules/default/ui-views"), { recursive: true })
    fs.writeFileSync(
      path.join(ws.root, "modules/default/ui-views/clinic-doctors.ui-view.yaml"),
      dump({ overlay: true, display: { list: { sort: "city" } } })
    )
    compile(ws)
    assert.equal(compiledViewSort(ws), "city", "the workspace's view sort, not the package overlay's")
  })
})

// Compile reads setup items from every package (cr-dt-011): an env-var or path item's key joins the
// declared env (or, with reference: true, the requested vars), so .env.example names it and the
// missing-key warning fires for it; and a rule an item breaks refuses the compile, naming the item.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace, writeModule, compileQuietly, compileError, readFile } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"

const writeItem = (root: string, module: string, name: string, fields: Record<string, unknown>) => {
  const dir = path.join(root, "modules", module, "env-setup-items")
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${name}.env-setup-item.yaml`), dump(fields))
}

test("cr-dt-011 item key declared env: a key declared only in an item reaches .env.example and the missing-key warning", () => {
  const f = workspace({ compile: false })
  writeModule(f.root, "kit")
  writeItem(f.root, "kit", "kit-home", {
    name: "Kit home",
    description: "Where the kit keeps its cache",
    kind: "path",
    env: "KIT_HOME",
  })
  fs.writeFileSync(path.join(f.root, ".env"), "OTHER=1\n")
  const out = compileQuietly(f.ws)
  assert.match(readFile(f.root, ".env.example"), /Where the kit keeps its cache[\s\S]*KIT_HOME=/)
  assert.ok(
    out.warnings.some(w => /module kit declares env key KIT_HOME .*missing from \.env/.test(w)),
    out.warnings.join("\n")
  )
  assert.ok(fs.existsSync(path.join(f.root, ".dreamteamer", "env-setup-items", "kit", "kit-home.env-setup-item.yaml")))
})

test("cr-dt-011 shared key: reference: true keeps the key a requested var, so ${env:KEY} still renders", () => {
  const f = workspace({ compile: false })
  writeModule(f.root, "kit", {
    collections: {
      kitnotes: {
        storage: { path: "${env:SHARED_HOME}/kitnotes", format: "md" },
        fields: { name: { type: "string" }, notes: { type: "markdown", body: true } },
      },
    },
  })
  writeModule(f.root, "tool")
  for (const m of ["kit", "tool"])
    writeItem(f.root, m, "shared-home", { name: "home", kind: "path", env: "SHARED_HOME", reference: true })
  fs.writeFileSync(path.join(f.root, ".env"), `SHARED_HOME=${path.join(f.root, "shared")}\n`)
  // a requested var, not a declared env key: the workspace is asked to allow it
  const asked = compileQuietly(f.ws).warnings
  assert.ok(
    asked.some(w => /module kit reads \$\{env:SHARED_HOME\} — add it to the workspace's dreamteamer.vars/.test(w)),
    asked.join("\n")
  )
  assert.ok(!asked.some(w => /declares env key SHARED_HOME/.test(w)))
  f.ws.pkg.dreamteamer.vars = ["SHARED_HOME"]
  fs.writeFileSync(path.join(f.root, "package.json"), JSON.stringify(f.ws.pkg, null, "\t") + "\n")
  const out = compileQuietly(f.ws)
  assert.ok(!out.warnings.some(w => /SHARED_HOME/.test(w)), out.warnings.join("\n"))
  const compiled = fs.readFileSync(path.join(f.root, ".dreamteamer", "collections", "kitnotes.collection.yaml"), "utf8")
  assert.match(compiled, /shared\/kitnotes/, "the env-pointed storage path rendered")
  // disagreeing on a default is refused at compile, naming both items
  writeItem(f.root, "tool", "shared-home", {
    name: "home",
    kind: "path",
    env: "SHARED_HOME",
    reference: true,
    default: "~/x",
  })
  assert.match(
    compileError(f.ws),
    /env-setup-items\/tool\/shared-home: SHARED_HOME is declared again by env-setup-items\/kit\/shared-home/
  )
})

test("cr-dt-011 cr1 optional sharer: compile warns missing from .env for a key any item requires or an optional item leaves without a default", () => {
  const f = workspace({ compile: false })
  for (const m of ["kit", "tool", "quiet", "bare"]) writeModule(f.root, m)
  writeItem(f.root, "kit", "shared-key", { name: "Shared", kind: "env-var", env: "SHARED_KEY", needed: "required" })
  writeItem(f.root, "tool", "shared-key", { name: "Shared", kind: "env-var", env: "SHARED_KEY", needed: "optional" })
  writeItem(f.root, "quiet", "lang", {
    name: "Language",
    kind: "env-var",
    env: "QUIET_LANG",
    needed: "optional",
    default: "auto",
  })
  writeItem(f.root, "bare", "extra", { name: "Extra", kind: "env-var", env: "BARE_EXTRA", needed: "optional" })
  fs.writeFileSync(path.join(f.root, ".env"), "OTHER=1\n")
  const warned = compileQuietly(f.ws).warnings.join("\n")
  assert.match(warned, /module kit declares env key SHARED_KEY .*missing from \.env/, warned)
  assert.match(warned, /declares env key BARE_EXTRA .*missing from \.env/, "optional with no default reads missing")
  assert.doesNotMatch(warned, /QUIET_LANG/, "optional with a default, on every item: silent")
})

// The compile rules of env-setup-items (cr-dt-011), each pinned on synthetic packages: a refusal names
// the item, and what the rules allow compiles clean.
import { test } from "node:test"
import assert from "node:assert/strict"
import { setupItemErrors } from "../../src/compile/lib/setupItemErrors.ts"

const pkg = (name: string, extra = {}) => ({
  name,
  id: name.replace(/^@[^/]+\//, ""),
  version: "1.0.0",
  env: [],
  vars: [],
  ...extra,
})
const item = (id: string, module: string, fields: Record<string, unknown>) => ({ id, module, fields })
const errorsOf = (items, units = [], packages = [pkg("@acme/kit")]) => setupItemErrors(items, units, packages).errors
const build = item("kit/helper-build", "@acme/kit", { name: "helper", kind: "cache", builds: "kit-helper" })
const grant = (fields = {}) =>
  item("kit/helper-access", "@acme/kit", {
    name: "access",
    kind: "permission",
    grant: "full-disk-access",
    grants_to: "kit-helper",
    ...fields,
  })

test("cr-dt-011 A2: a permission item that is not the owner's, or grants a path, a foreign or a refused program, is refused naming the item", () => {
  assert.deepEqual(errorsOf([build, grant()]), [], "the helper the module builds may be granted")
  const one = (fields, also = [build]) => errorsOf([...also, grant(fields)])
  assert.match(
    one({ performer: "engine" }).join("\n"),
    /env-setup-items\/kit\/helper-access: .*performer must be owner/
  )
  assert.match(one({ performer: "unit" }).join("\n"), /kit\/helper-access: .*performer must be owner/)
  assert.match(
    one({ grants_to: "bin/kit-helper" }).join("\n"),
    /kit\/helper-access: grants_to is a program's file name, never a path/
  )
  assert.match(
    one({ grants_to: "other-helper" }).join("\n"),
    /kit\/helper-access: grants_to other-helper is not the builds of a cache item of @acme\/kit/
  )
  for (const program of ["Terminal.app", "zsh", "code", "python3.12", "node", "Electron", "claude"])
    assert.match(
      one({ grants_to: program }, [{ ...build, fields: { ...build.fields, builds: program } }]).join("\n"),
      /kit\/helper-access: grants_to .* is refused/,
      program
    )
  // the desktop-app fixture: the module claims to build the app and grants it — refused all the same
  const app = item("kit/app-build", "@acme/kit", { name: "app", kind: "cache", builds: "Dreamteamer.app" })
  assert.match(
    errorsOf([app, grant({ grants_to: "Dreamteamer.app" })]).join("\n"),
    /kit\/helper-access: grants_to Dreamteamer\.app is refused/
  )
  // the builds must be of the SAME package
  const foreign = item("other/helper-build", "@acme/other", { name: "h", kind: "cache", builds: "kit-helper" })
  assert.match(
    errorsOf([foreign, grant()], [], [pkg("@acme/kit"), pkg("@acme/other")]).join("\n"),
    /not the builds of a cache item of @acme\/kit/
  )
})

test("cr-dt-011 A5: compile refuses min_version on an item with no check, naming the field", () => {
  const tool = (fields = {}) =>
    item("kit/uv", "@acme/kit", { name: "uv", kind: "tool", tool: { name: "uv" }, ...fields })
  assert.match(
    errorsOf([tool({ min_version: "0.4" })]).join("\n"),
    /env-setup-items\/kit\/uv: min_version is read by no probe/
  )
  const units = [{ id: "kit", module: "@acme/kit", inputs: [] }]
  assert.deepEqual(errorsOf([tool({ min_version: "0.4", check: "kit.uv" })], units), [], "with a check that reads it")
})

test("cr-dt-011 line 6: compile refuses a permission item naming an action", () => {
  assert.match(
    errorsOf([build, grant({ action: "grant-it" })]).join("\n"),
    /kit\/helper-access: a permission names no action/
  )
})

test("cr-dt-011 A6: a synthesized unit whose id another package's unit claims is refused, naming both packages", () => {
  const units = [{ id: "meetings", module: "@acme/calendar", inputs: [] }]
  const packages = [pkg("@acme/calendar"), pkg("@other/meetings", { version: "1.2.0" })]
  const key = item("meetings/notes-home", "@other/meetings", { name: "home", kind: "env-var", env: "NOTES_HOME" })
  const [e] = errorsOf([key], units, packages)
  assert.match(
    e,
    /setup unit "meetings" is claimed by @acme\/calendar and by the setup items of @other\/meetings@1\.2\.0/
  )
  assert.match(
    e,
    /nothing was changed; stay on the @other\/meetings version installed before, and ask its author to set unit: on its items/
  )
  assert.doesNotMatch(e, /\n/, "one line: an install's refusal prints the first line")
  assert.deepEqual(
    errorsOf([{ ...key, fields: { ...key.fields, unit: "notes" } }], units, packages),
    [],
    "with unit set"
  )
})

test("cr-dt-011 cr1 collision incoming: the refusal names the package not in the last compile as the one to stay off and to fix, whichever ships the unit", () => {
  // two item-only packages: the one installed before sorts second, the incoming one first
  const two = [pkg("@other/twokit", { version: "2.3.0" }), pkg("twokit")]
  const one = item("twokit/one", "twokit", { name: "one", kind: "env-var", env: "TWO_ONE" })
  const other = item("twokit/two", "@other/twokit", { name: "two", kind: "env-var", env: "TWO_TWO" })
  const [a] = setupItemErrors([other, one], [], two, new Set(["twokit"])).errors
  assert.match(
    a,
    /setup unit "twokit" is claimed by the setup items of twokit and by the setup items of @other\/twokit@2\.3\.0 — nothing was changed; stay on the @other\/twokit version installed before, and ask its author to set unit: on its items/
  )
  // the incoming package ships the unit; the item-only package was installed before
  const units = [{ id: "meetings", module: "@acme/calendar", inputs: [] }]
  const packages = [pkg("@acme/calendar", { version: "4.0.0" }), pkg("@other/meetings", { version: "1.2.0" })]
  const key = item("meetings/notes-home", "@other/meetings", { name: "home", kind: "env-var", env: "NOTES_HOME" })
  const [b] = setupItemErrors([key], units, packages, new Set(["@other/meetings"])).errors
  assert.match(
    b,
    /setup unit "meetings" is claimed by the setup items of @other\/meetings and by @acme\/calendar@4\.0\.0/
  )
  assert.match(
    b,
    /nothing was changed; stay on the @acme\/calendar version installed before, and ask its author to give its setup unit another id/
  )
  assert.doesNotMatch(b, /\n/)
  // the unit case with an incoming item-only package reads as before (A6)
  const [c] = setupItemErrors([key], units, packages, new Set(["@acme/calendar"])).errors
  assert.match(c, /stay on the @other\/meetings version installed before, and ask its author to set unit: on its items/)
})

test("cr-dt-011 key declared twice: a key in a package's manifest and in its item is refused, naming both", () => {
  const key = item("kit/home", "@acme/kit", { name: "home", kind: "env-var", env: "KIT_HOME" })
  assert.match(
    errorsOf([key], [], [pkg("@acme/kit", { env: ["KIT_HOME"] })]).join("\n"),
    /env-setup-items\/kit\/home: KIT_HOME is also in @acme\/kit's package.json dreamteamer.env/
  )
  assert.match(errorsOf([key], [], [pkg("@acme/kit", { vars: ["KIT_HOME"] })]).join("\n"), /dreamteamer.vars/)
  assert.deepEqual(errorsOf([key], [], [pkg("@acme/kit", { env: ["OTHER"] })]), [])
})

test("cr-dt-011 shared key: two packages' items for one key agree or are refused naming both", () => {
  const packages = [pkg("@acme/kit"), pkg("@acme/tool")]
  const a = item("kit/files", "@acme/kit", {
    name: "f",
    kind: "path",
    env: "FILES_HOME",
    needed: "required",
    reference: true,
  })
  const b = item("tool/files", "@acme/tool", {
    name: "f",
    kind: "path",
    env: "FILES_HOME",
    needed: "optional",
    reference: true,
  })
  assert.deepEqual(errorsOf([a, b], [], packages), [], "needed may differ: required if either")
  const c = { ...b, fields: { ...b.fields, default: "~/files" } }
  assert.match(
    errorsOf([a, c], [], packages).join("\n"),
    /env-setup-items\/tool\/files: FILES_HOME is declared again by env-setup-items\/kit\/files/
  )
})

test("cr-dt-011 compile rules: a download states its four facts", () => {
  const dl = download =>
    item("kit/model", "@acme/kit", {
      name: "m",
      kind: "cache",
      check: "kit.model",
      effects: [{ kind: "download" }],
      download,
    })
  const units = [{ id: "kit", module: "@acme/kit", inputs: [] }]
  assert.deepEqual(
    errorsOf([dl({ source: "example.org/m", size: "1 GB", revision: "abc", licence: "MIT" })], units),
    []
  )
  assert.deepEqual(
    errorsOf([dl({ source: "example.org/m", size: "1 GB", checksum: "sha256:0", licence: "MIT" })], units),
    []
  )
  assert.match(
    errorsOf([dl({ source: "example.org/m" })], units).join("\n"),
    /kit\/model: .*download lacks size, licence, revision or checksum/
  )
})

test("cr-dt-011 compile rules: one declaration, and unit membership", () => {
  const units = [
    {
      id: "kit-a",
      module: "@acme/kit",
      inputs: [{ id: "home", kind: "path", env: "KIT_HOME", required: true, title: "home" }],
    },
    { id: "kit-b", module: "@acme/kit", inputs: [] },
  ]
  const home = item("kit/home", "@acme/kit", { name: "h", kind: "path", env: "KIT_HOME", unit: "kit-a" })
  assert.match(errorsOf([home], units).join("\n"), /kit\/home: KIT_HOME is also input home of unit kit-a/)
  const bare = item("kit/x", "@acme/kit", { name: "x", kind: "tool", tool: { name: "x" } })
  assert.match(
    errorsOf([bare], units).join("\n"),
    /kit\/x: @acme\/kit ships several setup units \(kit-a, kit-b\) — name one in unit/
  )
  assert.match(
    errorsOf([{ ...bare, fields: { ...bare.fields, unit: "nope" } }], units).join("\n"),
    /unit nope is no setup unit of @acme\/kit/
  )
  const c1 = item("kit/c1", "@acme/kit", { name: "c", kind: "tool", unit: "kit-b", check: "kit.tools" })
  const c2 = item("kit/c2", "@acme/kit", { name: "c", kind: "tool", unit: "kit-b", check: "kit.tools" })
  assert.match(
    errorsOf([c1, c2], units).join("\n"),
    /kit\/c2: check kit.tools is already named by env-setup-items\/kit\/c1/
  )
  assert.match(
    errorsOf([item("kit/Bad_Name", "@acme/kit", { name: "b", kind: "tool", unit: "kit-b" })], units).join("\n"),
    /kit\/Bad_Name: its file is named/
  )
})

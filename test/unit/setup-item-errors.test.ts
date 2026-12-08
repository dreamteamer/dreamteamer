// The compile rules of env (cr-dt-011), each pinned on synthetic packages: a refusal names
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
const build = item("helper-build", "@acme/kit", { name: "helper", kind: "cache", builds: "kit-helper" })
const grant = (fields = {}) =>
  item("helper-access", "@acme/kit", {
    name: "access",
    kind: "permission",
    grant: "full-disk-access",
    grants_to: "kit-helper",
    ...fields,
  })

test("cr-dt-011 A2: a permission item that is not the owner's, or grants a path, a foreign or a refused program, is refused naming the item", () => {
  assert.deepEqual(errorsOf([build, grant()]), [], "the helper the module builds may be granted")
  const one = (fields, also = [build]) => errorsOf([...also, grant(fields)])
  assert.match(one({ performer: "engine" }).join("\n"), /env\/helper-access: .*performer must be owner/)
  assert.match(one({ performer: "unit" }).join("\n"), /helper-access: .*performer must be owner/)
  assert.match(
    one({ grants_to: "bin/kit-helper" }).join("\n"),
    /helper-access: grants_to is a program's file name, never a path/
  )
  assert.match(
    one({ grants_to: "other-helper" }).join("\n"),
    /helper-access: grants_to other-helper is not the builds of a cache item of @acme\/kit/
  )
  for (const program of ["Terminal.app", "zsh", "code", "python3.12", "node", "Electron", "claude"])
    assert.match(
      one({ grants_to: program }, [{ ...build, fields: { ...build.fields, builds: program } }]).join("\n"),
      /helper-access: grants_to .* is refused/,
      program
    )
  // the desktop-app fixture: the module claims to build the app and grants it — refused all the same
  const app = item("app-build", "@acme/kit", { name: "app", kind: "cache", builds: "Dreamteamer.app" })
  assert.match(
    errorsOf([app, grant({ grants_to: "Dreamteamer.app" })]).join("\n"),
    /helper-access: grants_to Dreamteamer\.app is refused/
  )
  // the builds must be of the SAME package
  const foreign = item("helper-build", "@acme/other", { name: "h", kind: "cache", builds: "kit-helper" })
  assert.match(
    errorsOf([foreign, grant()], [], [pkg("@acme/kit"), pkg("@acme/other")]).join("\n"),
    /not the builds of a cache item of @acme\/kit/
  )
})

test("cr-dt-011 A5: compile refuses min_version on an item with no check, naming the field", () => {
  const tool = (fields = {}) => item("uv", "@acme/kit", { name: "uv", kind: "tool", tool: { name: "uv" }, ...fields })
  assert.match(errorsOf([tool({ min_version: "0.4" })]).join("\n"), /env\/uv: min_version is read by no probe/)
  const units = [{ id: "kit", module: "@acme/kit", inputs: [] }]
  assert.deepEqual(errorsOf([tool({ min_version: "0.4", check: "kit.uv" })], units), [], "with a check that reads it")
})

test("cr-dt-011 line 6: compile refuses a permission item naming an action", () => {
  assert.match(
    errorsOf([build, grant({ action: "grant-it" })]).join("\n"),
    /helper-access: a permission names no action/
  )
})

test("cr-dt-011 A6: a synthesized unit whose id another package's unit claims is refused, naming both packages", () => {
  const units = [{ id: "meetings", module: "@acme/calendar", inputs: [] }]
  const packages = [pkg("@acme/calendar"), pkg("@other/meetings", { version: "1.2.0" })]
  const key = item("NOTES_HOME", "@other/meetings", { name: "home", kind: "env-var" })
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
  const one = item("TWO_ONE", "twokit", { name: "one", kind: "env-var" })
  const other = item("TWO_TWO", "@other/twokit", { name: "two", kind: "env-var" })
  const [a] = setupItemErrors([other, one], [], two, new Set(["twokit"])).errors
  assert.match(
    a,
    /setup unit "twokit" is claimed by the setup items of twokit and by the setup items of @other\/twokit@2\.3\.0 — nothing was changed; stay on the @other\/twokit version installed before, and ask its author to set unit: on its items/
  )
  // the incoming package ships the unit; the item-only package was installed before
  const units = [{ id: "meetings", module: "@acme/calendar", inputs: [] }]
  const packages = [pkg("@acme/calendar", { version: "4.0.0" }), pkg("@other/meetings", { version: "1.2.0" })]
  const key = item("NOTES_HOME", "@other/meetings", { name: "home", kind: "env-var" })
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
  const key = item("KIT_HOME", "@acme/kit", { name: "home", kind: "env-var" })
  assert.match(
    errorsOf([key], [], [pkg("@acme/kit", { env: ["KIT_HOME"] })]).join("\n"),
    /env\/KIT_HOME: KIT_HOME is also in @acme\/kit's package.json dreamteamer.env/
  )
  assert.match(errorsOf([key], [], [pkg("@acme/kit", { vars: ["KIT_HOME"] })]).join("\n"), /dreamteamer.vars/)
  assert.deepEqual(errorsOf([key], [], [pkg("@acme/kit", { env: ["OTHER"] })]), [])
})

test("cr-dt-011 shared key: two packages' items for one key agree or are refused naming both", () => {
  const packages = [pkg("@acme/kit"), pkg("@acme/tool")]
  const a = item("FILES_HOME", "@acme/kit", { name: "f", kind: "path", needed: "required", reference: true })
  const b = item("FILES_HOME", "@acme/tool", { name: "f", kind: "path", needed: "optional", reference: true })
  const { errors, records } = setupItemErrors([a, b], [], packages)
  assert.deepEqual(errors, [], "needed may differ: required if either")
  assert.equal(records.get("FILES_HOME").needed, "required")
  assert.equal(records.get("FILES_HOME").reference, true, "every declaration keeps it a var")
  assert.deepEqual(records.get("FILES_HOME").modules, ["@acme/kit", "@acme/tool"])
  const c = { ...b, fields: { ...b.fields, default: "~/files" } }
  assert.match(
    errorsOf([a, c], [], packages).join("\n"),
    /env\/FILES_HOME: default differs between @acme\/kit\/env-items\/FILES_HOME\.item\.yaml \(@acme\/kit\) and @acme\/tool\/env-items\/FILES_HOME\.item\.yaml \(@acme\/tool\)/
  )
})

test("cr-dt-011 compile rules: a download states its four facts", () => {
  const dl = download =>
    item("kit-model", "@acme/kit", {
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
    /env\/kit-model: .*download lacks size, licence, revision or checksum/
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
  const home = item("KIT_HOME", "@acme/kit", { name: "h", kind: "path", unit: "kit-a" })
  assert.match(errorsOf([home], units).join("\n"), /env\/KIT_HOME: KIT_HOME is also input home of unit kit-a/)
  const bare = item("kit-x", "@acme/kit", { name: "x", kind: "tool", tool: { name: "x" } })
  assert.match(
    errorsOf([bare], units).join("\n"),
    /env\/kit-x: @acme\/kit ships several setup units \(kit-a, kit-b\) — name one in unit/
  )
  assert.match(
    errorsOf([{ ...bare, fields: { ...bare.fields, unit: "nope" } }], units).join("\n"),
    /unit nope is no setup unit of @acme\/kit/
  )
  const c1 = item("kit-c1", "@acme/kit", { name: "c", kind: "tool", unit: "kit-b", check: "kit.tools" })
  const c2 = item("kit-c2", "@acme/kit", { name: "c", kind: "tool", unit: "kit-b", check: "kit.tools" })
  assert.match(
    errorsOf([c1, c2], units).join("\n"),
    /env\/kit-c2: check kit.tools of unit kit-b is already named by env\/kit-c1/
  )
  assert.match(
    errorsOf([item("Bad_Name", "@acme/kit", { name: "b", kind: "tool", unit: "kit-b" })], units).join("\n"),
    /env\/Bad_Name: its file is named/
  )
})

test("cr-dt-011 key id rule: a key item is named its key in capitals, any other a lowercase slug; env is never authored; ids never differ only in case", () => {
  const units = [{ id: "kit", module: "@acme/kit", inputs: [] }]
  const said = items => setupItemErrors(items, units, [pkg("@acme/kit")]).errors.join("\n")
  const ok = [
    item("KIT_HOME", "@acme/kit", { name: "home", kind: "path" }),
    item("KIT_TOKEN", "@acme/kit", { name: "token", kind: "env-var", secret: true }),
    item("kit-cache", "@acme/kit", { name: "cache", kind: "path" }),
    item("kit-cli", "@acme/kit", { name: "cli", kind: "tool", tool: { name: "kit-cli" } }),
  ]
  const { errors, records } = setupItemErrors(ok, units, [pkg("@acme/kit")])
  assert.deepEqual(errors, [])
  assert.equal(records.get("KIT_HOME").env, "KIT_HOME", "a key item's record carries env equal to its id")
  assert.equal(records.get("KIT_TOKEN").env, "KIT_TOKEN")
  assert.equal(records.get("kit-cache").env, undefined, "a path no key names has no env")
  assert.equal(records.get("kit-cli").env, undefined)

  assert.match(
    said([item("kit-token", "@acme/kit", { name: "t", kind: "env-var" })]),
    /env\/kit-token: .*an env-var item is named exactly its key, in capitals/
  )
  for (const kind of ["tool", "cache", "permission"])
    assert.match(
      said([item("KIT_CLI", "@acme/kit", { name: "c", kind })]),
      new RegExp(`env/KIT_CLI: a ${kind} item is named a lowercase slug`),
      kind
    )
  assert.match(
    said([
      item("kit-x", "@acme/kit", { name: "x", kind: "tool", tool: { name: "x" }, unit: "kit" }),
      item("Kit_Bad", "@acme/kit", { name: "b", kind: "path" }),
    ]),
    /env\/Kit_Bad: .*a key in capitals .* or a lowercase slug/
  )
  assert.match(
    said([item("KIT_HOME", "@acme/kit", { name: "h", kind: "path", env: "KIT_HOME" })]),
    /env\/KIT_HOME: .*env is never written in a source — the id is the key/
  )
  assert.match(
    said([
      item("KIT_HOME", "@acme/kit", { name: "h", kind: "path" }),
      item("kit_home", "@acme/kit", { name: "h", kind: "path" }),
    ]),
    /env\/kit_home: .*differs from env\/KIT_HOME only in case/
  )
  assert.match(
    said([
      item("ABC", "@acme/kit", { name: "a", kind: "path" }),
      item("abc", "@acme/kit", { name: "a", kind: "tool", tool: { name: "abc" } }),
    ]),
    /env\/abc: .*differs from env\/ABC only in case/
  )
  // across packages, the refusal is the install's: the incoming package to stay on, and its author
  const two = [pkg("@acme/kit"), pkg("@other/tool", { version: "2.0.0" })]
  const [e] = setupItemErrors(
    [
      item("HOFOLD", "@acme/kit", { name: "a", kind: "path" }),
      item("hofold", "@other/tool", { name: "a", kind: "path" }),
    ],
    units,
    two,
    new Set(["@acme/kit"])
  ).errors
  assert.match(
    e,
    /env\/hofold of @other\/tool: its id differs from env\/HOFOLD of @acme\/kit only in case — a case-folding disk holds one; nothing was changed; stay on the @other\/tool version installed before \(not 2\.0\.0\), and ask its author to rename its id/
  )
  // whichever sorts first, the refusal is about the incoming declaration and names the package that held the id
  const [f] = setupItemErrors(
    [
      item("hofold", "@other/tool", { name: "a", kind: "path" }),
      item("HOFOLD", "@acme/kit", { name: "a", kind: "path" }),
    ],
    units,
    two,
    new Set(["@acme/kit"])
  ).errors
  assert.match(f, /^env\/hofold of @other\/tool: its id differs from env\/HOFOLD of @acme\/kit only in case/)
})

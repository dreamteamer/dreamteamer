// cr-dt-012 Task 12: `dt env` follows cr-dt-011's collection `env`, one record per key (ENV D28, D30). A row
// links its record as `env/<id>`; a module's block lists every record whose `modules` names it; a key two
// modules need is one record listed under each, its `also` read from `modules` plus any package.json names;
// `scope` is a field of the collection and of a module's env-items source, on ESI D18's must-agree list.
// Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, run, LAYERS_ITEMS } from "./cr-dt-012-lib.ts"

type Row = { module: string; key: string; state: string; also: string[]; item?: string; scope: string }

const envJson = (fx: Parameters<typeof run>[0], args: string[] = []) => {
  const r = run(fx, ["env", ...args, "--json"])
  assert.equal(r.code, 0, r.out)
  return JSON.parse(r.stdout) as { rows: Row[] }
}

test("cr-dt-012 t12 shared-key: a key two packages' env items declare is one record, listed under each module, also from modules and package.json", () => {
  const fx = envFixture({
    otherItems: { LAYERS_KEY: LAYERS_ITEMS.LAYERS_KEY },
    plainEnv: ["PLAIN_KEY", "LAYERS_KEY"],
    dotenv: "LAYERS_KEY=shared-synthetic\n",
  })
  const records = JSON.parse(run(fx, ["list", "env", "--json"]).stdout) as { id: string; modules: string[] }[]
  const record = records.find(r => r.id === "LAYERS_KEY")
  assert.deepEqual(record?.modules, ["@synthetic/layers", "@synthetic/other"], "one record, both modules")
  const rows = envJson(fx).rows.filter(r => r.key === "LAYERS_KEY")
  assert.deepEqual(
    rows.map(r => r.module),
    ["@synthetic/layers", "@synthetic/other", "@synthetic/plain"],
    "listed under each module that needs it"
  )
  for (const r of rows) {
    assert.equal(r.item, "env/LAYERS_KEY", `${r.module}: the row links the one record`)
    assert.equal(r.state, rows[0].state, `${r.module}: one state, read once`)
    assert.deepEqual(
      r.also,
      ["@synthetic/layers", "@synthetic/other", "@synthetic/plain"].filter(m => m !== r.module),
      `${r.module}: also`
    )
  }
  // `dt env <module>` lists every record whose modules names it
  assert.ok(
    envJson(fx, ["other"]).rows.some(r => r.key === "LAYERS_KEY"),
    "dt env other lists the record it shares"
  )
  // a module with its own record is not marked as package.json keys; one with none is
  const text = run(fx, ["env"])
  assert.equal(text.code, 0, text.out)
  assert.match(text.stdout, /^other$/m)
  assert.match(text.stdout, /^plain\s+\(package\.json keys\)/m)
  assert.match(text.stdout, /^ {2}LAYERS_KEY\s+required\s+ready\s+workspace\s+also: other, plain$/m)
})

test("cr-dt-012 t12 scope-must-agree: two env-items declarations of one id whose scope differs are a compile error naming the id, the field and both files", () => {
  const fx = envFixture({ otherItems: { LAYERS_KEY: LAYERS_ITEMS.LAYERS_KEY } })
  const other = path.join(fx.root, "node_modules", "@synthetic", "other", "env-items", "LAYERS_KEY.item.yaml")
  const layers = path.join(fx.root, "node_modules", "@synthetic", "layers", "env-items", "LAYERS_KEY.item.yaml")
  const base = fs.readFileSync(other, "utf8")
  // workspace against the default (user): refused, naming the id, the field and both files
  fs.writeFileSync(other, `${base}scope: workspace\n`)
  const c = run(fx, ["compile"])
  assert.notEqual(c.code, 0, c.out)
  assert.match(
    c.out,
    /env\/LAYERS_KEY: scope differs between node_modules\/@synthetic\/layers\/env-items\/LAYERS_KEY\.item\.yaml \(@synthetic\/layers\) and node_modules\/@synthetic\/other\/env-items\/LAYERS_KEY\.item\.yaml \(@synthetic\/other\)/
  )
  // the default and a stated user agree
  fs.writeFileSync(other, `${base}scope: user\n`)
  assert.equal(run(fx, ["compile"]).code, 0, "no scope and scope: user agree")
  // both workspace: one record, scope workspace, read by dt env and dt get
  fs.writeFileSync(other, `${base}scope: workspace\n`)
  fs.writeFileSync(layers, `${fs.readFileSync(layers, "utf8")}scope: workspace\n`)
  const ok = run(fx, ["compile"])
  assert.equal(ok.code, 0, ok.out)
  assert.equal(JSON.parse(run(fx, ["get", "env/LAYERS_KEY", "--json"]).stdout).scope, "workspace")
  assert.ok(
    envJson(fx)
      .rows.filter(r => r.key === "LAYERS_KEY")
      .every(r => r.scope === "workspace")
  )
})

test("cr-dt-012 t12 scope-field: scope is a field of the collection env, user or workspace, default user", () => {
  const fx = envFixture()
  const schema = JSON.parse(run(fx, ["get", "collections/env", "--json"]).stdout) as {
    fields: Record<string, { enum?: string[]; default?: string }>
  }
  assert.deepEqual(schema.fields.scope?.enum, ["user", "workspace"])
  assert.equal(schema.fields.scope?.default, "user")
})

test("cr-dt-012 p-dt-env-names-the-collection: dt env's footer and dt env --help name the requirements, dt list env; a --json row's item is env/<id>", () => {
  const fx = envFixture({ dotenv: "LAYERS_KEY=named-synthetic\n" })
  const text = run(fx, ["env"])
  assert.equal(text.code, 0, text.out)
  assert.match(text.stdout.trimEnd().split("\n").at(-1) ?? "", /^requirements: dt list env$/, "the footer")
  for (const args of [
    ["env", "--help"],
    ["env", "-h"],
  ]) {
    const help = run(fx, args)
    assert.equal(help.code, 0, `dt ${args.join(" ")}: ${help.out}`)
    assert.match(help.stdout, /^ {2}env {9}\[<module>\]/m, "dt env's block of dt help")
    assert.match(help.stdout, /requirements: dt list env/)
    assert.doesNotMatch(help.out, /named-synthetic/)
  }
  assert.match(run(fx, ["help"]).stdout, /requirements: dt list env/, "dt help says the same")
  const rows = (JSON.parse(run(fx, ["env", "--json"]).stdout) as { rows: Row[] }).rows
  for (const key of ["LAYERS_KEY", "LAYERS_HOME", "LAYERS_LANG", "LAYERS_TOKEN"])
    assert.equal(rows.find(r => r.key === key)?.item, `env/${key}`, key)
})

test("cr-dt-012 t12 secret-template-error: a template naming a secret key throws SecretTemplateError by name, exported from the package entry", async () => {
  const api = await import("../../src/api.ts")
  const ctx = {
    env: new Map([["LAYERS_TOKEN", "tok-t12-synthetic"]]),
    workspaceFolder: "/synthetic",
    declared: ["LAYERS_TOKEN"],
    secret: new Set(["LAYERS_TOKEN"]),
  }
  // the source entry and the built one plan 3's host imports
  const built = await import(new URL("../../dist/api.js", import.meta.url).href)
  for (const entry of [api, built] as (typeof api)[]) {
    assert.equal(typeof entry.SecretTemplateError, "function", "exported")
    let thrown: unknown
    try {
      entry.renderTemplate("${env:LAYERS_TOKEN}/x", ctx)
    } catch (e) {
      thrown = e
    }
    assert.ok(thrown instanceof entry.SecretTemplateError, String(thrown))
    assert.equal((thrown as Error).name, "SecretTemplateError")
    assert.equal((thrown as { key: string }).key, "LAYERS_TOKEN")
    assert.doesNotMatch(String(thrown), /tok-t12-synthetic/)
  }
})

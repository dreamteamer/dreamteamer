// Tier 2 — `dt get collections/<c>`: what a session reads before its first write of a kind. It has to
// hold every rule a write is judged by, and its `add` line has to be one the verb accepts.
import { test, describe, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { load } from "../../src/lib/yaml.ts"
import { workspace, simpleCollection, readFile, dt, WS_MODULE } from "../helpers/ws.ts"

const RUNS = {
  ids: { from: "{{ created | date }}--{{ name | slug }}", pattern: "^[a-z0-9-]+$" },
  storage: { path: "data/runs" },
  constraints: [{ if: { required: ["ended"] }, then: { required: ["verdict"] } }],
  display: { nav: { icon: "play" } },
  fields: {
    name: { type: "string", required: true, description: "What ran." },
    status: { type: "string", enum: ["open", "done"], default: "open", required: true },
    code: { type: "string", pattern: "^[A-Z]{3}$", unique: true, examples: ["ABC"] },
    ended: { type: "date" },
    verdict: { type: "string" },
    minutes: { type: "integer", minimum: 1, display: { unit: "min", width: 80 } },
    hash: { type: "string", description: "Of the output.", display: { editable: false } },
    shelf: { type: "shelves" },
    steps: {
      type: "object",
      many: true,
      fields: {
        command: { type: "string", required: true, description: "What it runs.", display: { width: 200 } },
        display: { type: "string", description: "A sub-field that is named display." },
      },
    },
    scores: { type: "map", values: { type: "object", fields: { points: { type: "number", description: "Of ten." } } } },
    page: { type: "html" },
    compiled: { type: "boolean", description: "A field that is named compiled." },
    notes: { type: "markdown", body: true },
  },
}
const COLLECTIONS = {
  runs: RUNS,
  // a constraint asks for another field unless the status says otherwise, and the line gives no status
  calls: {
    constraints: [
      { if: { required: ["status"], properties: { status: { const: "open" } } }, else: { required: ["choice"] } },
    ],
    fields: {
      name: { type: "string", required: true },
      status: { type: "string", enum: ["open", "made"], default: "made" },
      choice: { type: "string" },
      maker: { type: "string", display: { editable: "create" } },
      blank: { type: "string", description: "Its display is empty.", display: null },
    },
  },
  // one field OR another, one of them an object: the writer picks, so the line names neither
  sheets: {
    constraints: [{ anyOf: [{ required: ["link"] }, { required: ["cells"] }] }],
    fields: {
      name: { type: "string", required: true },
      link: { type: "string" },
      cells: { type: "object", fields: { a1: { type: "string" } } },
    },
  },
  // a constraint the line already answers, and a default row that lacks a field of the row's own
  tours: {
    constraints: [{ if: { not: { required: ["guide"] } }, then: { required: ["backup"] } }],
    fields: {
      name: { type: "string", required: true },
      guide: { type: "string", required: true },
      backup: { type: "string" },
      hour: { type: "string" },
      stops: {
        type: "object",
        many: true,
        default: [{ place: "here" }],
        fields: { place: { type: "string" }, hour: { type: "string", required: true } },
      },
    },
  },
  // stored inside its parent's folder, and not addable by a command
  kids: {
    storage: { under: { parent: "shelf", subfolder: "kids" } },
    fields: {
      name: { type: "string", required: true },
      shelf: { type: "racks", required: true },
      steps: { type: "object", many: true, required: true, fields: { what: { type: "string" } } },
    },
  },
  racks: { storage: { shape: "folder", entry: "rack.md" }, ...simpleCollection() },
  shelves: simpleCollection({
    fields: { ...simpleCollection().fields, runs: { type: "runs", many: true, mirror_of: "shelf" } },
  }),
  scans: { storage: { format: "binary" }, fields: {} },
  // no title field, and one required field a flag carries
  marks: {
    record_title: "{{ id }}",
    ids: { from: "{{ run | basename }}" },
    fields: { run: { type: "runs", required: true }, notes: { type: "markdown", body: true } },
  },
  // the id template needs a field nothing on the line gives
  accounts: {
    ids: { from: "{{ handle }}" },
    fields: { name: { type: "string", required: true }, handle: { type: "string" } },
  },
  counted: { ids: { from: "{{ seq }}--{{ name | slug }}" }, fields: { name: { type: "string", required: true } } },
  // required fields named like a flag of the verb, and like the switch to another workspace
  links: { fields: { name: { type: "string", required: true }, from: { type: "string", required: true } } },
  seats: { fields: { name: { type: "string", required: true }, workspace: { type: "string", required: true } } },
  plans: {
    fields: {
      name: { type: "string", required: true },
      steps: { type: "object", many: true, required: true, fields: { what: { type: "string" } } },
    },
  },
  books: {
    storage: { shape: "folder", entry: "index.md" },
    fields: { name: { type: "string", required: true }, cast: { type: "map", required: true } },
  },
}

describe("dt get collections/<c>: the short view", () => {
  let w: ReturnType<typeof workspace>
  const text = (c: string, ...flags: string[]): string => {
    const r = w.dt("get", `collections/${c}`, ...flags)
    assert.equal(r.code, 0, r.stderr)
    return r.stdout
  }
  const view = (c: string): any => load(text(c))

  before(() => {
    w = workspace({ compile: false, collections: COLLECTIONS })
    const own = path.join(w.root, "modules", WS_MODULE)
    fs.mkdirSync(path.join(own, "commands"), { recursive: true })
    fs.mkdirSync(path.join(own, "command-bindings"), { recursive: true })
    fs.writeFileSync(
      path.join(own, "commands", "close.command.md"),
      "---\nname: close\ndescription: close a run\n---\n\nClose it.\n"
    )
    fs.writeFileSync(
      path.join(own, "command-bindings", "close--runs.command-binding.yaml"),
      "command: commands/close\ncollection: collections/runs\nscope: record\navailable_when:\n  status:\n    _eq: open\ndone_when:\n  status:\n    _eq: done\n"
    )
    w = { ...w, dt: (...a) => dt(w.root, ...a) }
    const r = w.dt("compile")
    assert.equal(r.code, 0, r.stderr)
  })

  test("holds every rule a write is judged by, in the descriptor's own words", () => {
    const v = view("runs")
    const f = v.fields
    assert.deepEqual(v.constraints, RUNS.constraints)
    assert.deepEqual(v.ids, RUNS.ids)
    assert.deepEqual(f.name, RUNS.fields.name)
    assert.deepEqual(f.status, RUNS.fields.status)
    assert.deepEqual(f.code, RUNS.fields.code)
    assert.equal(f.steps.many, true)
    assert.deepEqual(f.steps.fields.command, { type: "string", required: true, description: "What it runs." })
    assert.equal(f.scores.values.fields.points.description, "Of ten.")
    assert.equal(typeof f.page.maxLength, "number", "a limit compile supplied is a limit")
    assert.deepEqual(f.shelf, { type: "shelves" }, "a supplied title or on_delete is noise")
    // the author wrote no suffix and no format, and a file named by hand needs both
    assert.deepEqual(v.storage, { path: "data/runs", format: "md", shape: "file", suffix: "run" })
  })

  test("leaves out how it is drawn and what compile recorded, and only those", () => {
    const v = view("runs")
    assert.equal("compiled" in v, false)
    assert.equal("display" in v, false)
    assert.equal(v.fields.hash.display, undefined)
    assert.equal(v.fields.hash.editable, false, "a command writes it")
    assert.equal(v.fields.minutes.unit, "min", "a number's unit is about the value")
    assert.equal(v.fields.steps.fields.command.display, undefined)
    // a field NAMED display or compiled is a field
    assert.equal(v.fields.steps.fields.display.type, "string")
    assert.equal(v.fields.compiled.type, "boolean")
  })

  test("a field whose display is empty prints like one without it, and the first lines explain both marks", () => {
    const f = view("calls").fields
    assert.deepEqual(f.blank, { type: "string", description: "Its display is empty." })
    assert.equal(f.maker.editable, "create")
    assert.match(
      text("calls"),
      /^# What a write needs\..*\n# `editable: false`:.*`editable: create`:.*\n# `constraints`/
    )
  })

  test("says what nobody sets by hand, and where to set it instead", () => {
    const v = view("shelves")
    assert.equal(v.fields.runs, undefined)
    assert.equal(v.read_only.runs, "set `shelf` on runs")
    for (const k of ["id", "created", "last_modified"]) assert.ok(v.read_only[k], k)
    // a computed field, on the one core kind that has them
    assert.ok(view("env").read_only.state)
    assert.equal(view("env").fields.state, undefined)
  })

  test("lists the bound commands with the conditions dt next judges by", () => {
    assert.deepEqual(view("runs").commands, [
      {
        command: "/close",
        does: "close a run",
        scope: "record",
        available_when: { status: { _eq: "open" } },
        done_when: { status: { _eq: "done" } },
      },
    ])
    assert.equal("commands" in view("shelves"), false)
  })

  test("of a row collection: an id names its file, so the line says so wherever no template does", () => {
    const name = { type: "string", required: true }
    const day = { type: "date", required: true }
    const ids = { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" }
    const rows = workspace({
      collections: {
        lines: { storage: { format: "csv" }, ids, fields: { name, date: day } },
        slips: { storage: { format: "csv" }, ids: { from: "{{ name | slug }}" }, fields: { name } },
        boxes: {
          storage: { format: "csv" },
          ids,
          fields: { name, date: day, size: { type: "object", required: true, fields: { w: { type: "integer" } } } },
        },
      },
    })
    const add = (c: string) => (load(rows.dt("get", `collections/${c}`).stdout) as any).add
    assert.equal(add("lines"), 'dt add lines "<name>" --date <date>')
    assert.equal(rows.dt("add", "lines", "Row one", "--date", "2026-03-01").code, 0)
    assert.equal(add("slips"), 'dt add slips "<name>" --id <file>/<row>')
    assert.equal(rows.dt("add", "slips", "Row one").code, 1, "the template names no file")
    assert.equal(rows.dt("add", "slips", "Row one", "--id", "2026-03/one").code, 0)
    assert.match(add("boxes"), /^write a row of data\/boxes\/<file>\.box\.csv by hand, .*`size`$/)
  })

  test("the add line is one the verb accepts", () => {
    const add = (c: string) => view(c).add
    assert.equal(add("runs"), 'dt add runs "<name>"')
    assert.equal(add("calls"), 'dt add calls "<name>" --choice <choice>')
    assert.equal(add("sheets"), 'dt add sheets "<name>"')
    assert.equal(add("tours"), 'dt add tours "<name>" --guide <guide>')
    assert.match(add("kids"), /^write data\/racks\/<shelf>\/kids\/<id>\.kid\.md by hand.*`steps`/)
    assert.equal(add("scans"), "dt add scans <id> --from <path>")
    assert.equal(add("marks"), "dt add marks --run <run>")
    assert.equal(add("accounts"), 'dt add accounts "<name>" --id <id>')
    assert.equal(add("counted"), 'dt add counted "<name>"')
    assert.match(add("links"), /^write data\/links\/<id>\.link\.md by hand, then dt check — no flag carries `from`$/)
    assert.match(add("seats"), /by hand.*`workspace`/)
    assert.match(add("plans"), /^write data\/plans\/<id>\.plan\.md by hand.*`steps`/)
    assert.match(add("books"), /^write data\/books\/<id>\/index\.md by hand.*`cast`/)
    assert.equal(add("skills"), undefined)
    // and the lines are run as printed
    const run = (...a: string[]) => {
      const r = w.dt("add", ...a)
      assert.equal(r.code, 0, `${a.join(" ")}: ${r.stderr}`)
    }
    run("runs", "First")
    run("calls", "Second", "--choice", "this")
    const id = JSON.parse(w.dt("list", "runs", "--json").stdout)[0].id
    run("marks", "--run", `runs/${id}`)
    run("accounts", "Main", "--id", "main")
    run("counted", "One")
    const file = path.join(w.root, "scan.txt")
    fs.writeFileSync(file, "x")
    run("scans", "first", "--from", file)
  })

  test("storage.path is the folder dt add writes to, where the author pointed at a variable", () => {
    const out = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "short-view-")))
    try {
      const e = workspace({
        compile: false,
        collections: { clips: simpleCollection({ storage: { path: "${env:CLIPS_ROOT}/clips" } }) },
      })
      const pkgFile = path.join(e.root, "modules", WS_MODULE, "package.json")
      const pkg = JSON.parse(readFile(e.root, `modules/${WS_MODULE}/package.json`)!)
      pkg.dreamteamer.env = ["CLIPS_ROOT"]
      fs.writeFileSync(pkgFile, JSON.stringify(pkg))
      fs.appendFileSync(path.join(e.root, ".env"), `\nCLIPS_ROOT=${out}\n`)
      const c = dt(e.root, "compile")
      assert.equal(c.code, 0, c.stderr)
      assert.equal(dt(e.root, "add", "clips", "One").code, 0)
      const v: any = load(dt(e.root, "get", "collections/clips").stdout)
      assert.ok(fs.existsSync(path.join(v.storage.path, `one.${v.storage.suffix}.md`)), v.storage.path)
    } finally {
      fs.rmSync(out, { recursive: true, force: true })
    }
  })

  test("--full is the compiled file byte for byte, past the 64 KB one pipe holds; --json is whole", () => {
    const fields: Record<string, any> = { name: { type: "string", required: true } }
    for (let i = 0; i < 300; i++) fields[`f${i}`] = { type: "string", description: "x".repeat(200) }
    const big = workspace({ collections: { wide: { fields } } })
    const file = readFile(big.root, ".dreamteamer/collections/wide.collection.yaml")!
    assert.ok(file.length > 65536)
    assert.equal(big.dt("get", "collections/wide", "--full").stdout, file)
    const short: any = load(big.dt("get", "collections/wide").stdout)
    assert.equal(Object.keys(short.fields).length, 301)
    const j = JSON.parse(text("runs", "--json"))
    assert.deepEqual(j.fields, RUNS.fields)
    assert.ok(j.compiled.json_schema)
  })

  test("--full is refused beside --json and --module, and on anything but a collection", () => {
    for (const extra of [["--json"], ["--module", WS_MODULE]]) {
      const r = w.dt("get", "collections/runs", "--full", ...extra)
      assert.equal(r.code, 1)
      assert.match(r.stderr, /--full prints the compiled file as it is/)
    }
    const r = w.dt("get", "skills/using-dreamteamer", "--full")
    assert.equal(r.code, 1)
    assert.match(r.stderr, /unknown flag "--full"/)
    assert.equal(w.dt("get", "collections/nowhere").code, 1)
    assert.equal(w.dt("get", "collections/nowhere", "--full").code, 1)
  })
})

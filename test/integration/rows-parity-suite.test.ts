// Tier 2 — the compatibility matrix of row collections (`storage.format: csv`) as an executable suite
// (design section 11, request line 4, acceptance T-13).
//
// THE INVENTORY IS THE ENGINE'S OWN. Verbs come from CORE_VERBS, field types from SCALAR_TYPES,
// filter operators from KNOWN_OPERATORS, the public API from `src/api.ts`, and the closed lists of
// field keys, storage keys and extension keys from the compiler and the loader. Every item must be
// classified below or the suite fails, so a verb, type, key or export added to the engine cannot go
// unconsidered for rows.
//
// EVERY CLASSIFICATION IS A RESULT, NOT A HOPE. Each item is one of:
//   same     rows answer exactly as one YAML file per record does: TWIN workspaces with the same
//            records under the same ids, one kept as files and one as rows, run the same command;
//            output, data, exit code and commits must be equal, every row file canonical. A case must
//            also be able to fail — a refusal in both, a no-op, an empty answer proves nothing
//            (the vacuity rule below)
//   refused  a row collection refuses it, with a message that says why — asserted by its words
//   na       not a record feature; the reason is written beside it, and no case runs
// There is no `gap`, `partial` or `unverified`: the build closed every one the spike left.
//
// Generated data only: invented names, neutral handles.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { workspace, copyWorkspace, compileQuietly, patchModulePkg, dt, git } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { dump, load } from "../../src/lib/yaml.ts"
import { Store } from "../../src/store/Store.ts"
import { CORE_VERBS } from "../../src/coreVerbs.ts"
import { VERB_FLAGS } from "../../src/lib/consts.ts"
import { KNOWN_OPERATORS, SCALAR_TYPES } from "../../src/record/consts.ts"
import * as api from "../../src/api.ts"
import { columnsOf, decodeRows, isCanonical } from "../../src/record/rowsCsv.ts"
import { serializeExports } from "../../src/exports/serializeExports.ts"
import { installRowsMerge } from "../../src/lib/git/rowsMerge.ts"
import { fileOfRow, isRows, readRow, writeRow } from "../../src/store/lib/rowFile.ts"

const E = "ledger/entries"
const P = "ledger/papers"
const V = "visits" // kept in a module that is its own repository (`storage.owner: module`)
const text = (f: string) => fs.readFileSync(new URL(f, import.meta.url), "utf8")
/** A closed list read out of a source file, tolerant of quoting and layout. */
const listIn = (file: string, name: string): string[] => {
  const src = text(file)
  const at = src.indexOf(name)
  assert.ok(at > 0, `${name} not found in ${file}`)
  const body = src.slice(src.indexOf("[", at), src.indexOf("]", at))
  return [...body.matchAll(/["']([A-Za-z_]+)["']/g)].map(m => m[1])
}
const INVENTORY = {
  verb: [...CORE_VERBS],
  type: [...SCALAR_TYPES, "<collection>", "<union>"],
  operator: [...KNOWN_OPERATORS],
  "field-key": listIn("../../src/compile/lib/resolveFields.ts", "const FIELD_KEYS"),
  "storage-key": listIn("../../src/compile/lib/shapeErrors.ts", "const STORAGE_KEYS"),
  "extension-key": listIn("../../src/extensions/loadExtensions.ts", "const CONTRIBUTION_KEYS"),
  // `dt get collections/<c>`: what it prints is chosen by a flag, and no other list here names one
  "get-collection-flag": VERB_FLAGS["collections:get"],
  api: Object.keys(api),
}

// ---------------------------------------------------------------- the twins
const rows = (format: string) => (format === "csv" ? { format: "csv" } : { format: "yaml" })
const MONTHLY = "{{ date | date:YYYY-MM }}/{{ name | slug }}"
const collections = (format: string) => ({
  people: {
    storage: { format: "yaml" },
    ids: { from: "{{ name | slug }}" },
    fields: { name: { type: "string", required: true }, entries: { type: E, many: true, mirror_of: "owner" } },
  },
  docs: {
    storage: { format: "md" },
    ids: { from: "{{ name | slug }}" },
    fields: {
      name: { type: "string", required: true },
      notes: { type: "markdown", body: true },
      entries: { type: E, many: true, mirror_of: "docs" },
    },
  },
  [P]: {
    storage: { ...rows(format), suffix: "slip" },
    ids: { from: MONTHLY },
    fields: {
      name: { type: "string", required: true },
      date: { type: "date", required: true },
      entries: { type: E, many: true, mirror_of: "papers" },
    },
  },
  "ledger/stamps": {
    // filed by a DATETIME: the month as written and the instant can fall in different months
    storage: rows(format),
    ids: { from: "{{ at | date:YYYY-MM }}/{{ name | slug }}" },
    fields: { name: { type: "string", required: true }, at: { type: "datetime", required: true } },
  },
  "ledger/scraps": {
    storage: rows(format),
    ids: { from: MONTHLY },
    fields: { name: { type: "string", required: true }, date: { type: "date", required: true } },
  },
  [E]: {
    storage: rows(format),
    ids: { from: MONTHLY },
    fields: {
      name: { type: "string", required: true, minLength: 2, maxLength: 40 },
      date: { type: "date", required: true },
      at: { type: "datetime" },
      amount: { type: "string", required: true, pattern: "^-?\\d+\\.\\d{2}$" },
      qty: { type: "integer", minimum: 0, maximum: 999 },
      rate: { type: "number" },
      ok: { type: "boolean" },
      status: { type: "string", enum: ["open", "cleared"], default: "open" },
      kind: { type: "string", const: "entry" },
      key: { type: "string", unique: true },
      link: { type: "url" },
      mail: { type: "email" },
      note: { type: "markdown" },
      page: { type: "html" },
      any: { type: "reference" },
      owner: { type: "people", on_delete: "set-null" },
      maybe: { type: "people", soft: true },
      either: { type: ["people", "docs"] },
      docs: { type: "docs", many: true },
      papers: { type: P, many: true, minItems: 1, maxItems: 3 },
      pair: { type: E },
      tags: { type: "string", many: true },
      meta: { type: "map" },
      counts: { type: "map", values: "integer" },
      box: { type: "object", fields: { w: { type: "integer" }, h: { type: "integer" } } },
      old: { type: "string", deprecated: true },
      secret: { type: "string", sensitive: true },
      "ext-key": { type: "string", passthrough: true },
      rank: { type: "position" },
    },
  },
})
/** The module-owned twin collection: its records live in `modules/keeper/data/visits`, committed there. */
const visits = (format: string) => ({
  storage: { ...rows(format), suffix: "visit", owner: "module" },
  ids: { from: MONTHLY },
  fields: { name: { type: "string", required: true }, date: { type: "date", required: true } },
})

// The extension, installed in both twins. It reads the store through the API it is activated with:
// `check` a warning on every cleared entry and a violation on one named "flagged row", `next` a note
// with two of the row's values, `doctor` a row counting the entries, `analyze` a note naming the entries'
// authored fields, from the draft's descriptors and from its parsed source.
const EXTENSION = `
export default function activate(dt) {
	const entries = ws => [...new dt.Store(ws).readAll(${JSON.stringify(E)})];
	return {
		analyze(draft) {
			const seen = d => Object.keys(d.fields ?? {}).slice(0, 3).join(",");
			return { notes: ["analyze saw " + seen(draft.descriptors.get(${JSON.stringify(E)})) + " | " + seen(draft.parse("collections/" + ${JSON.stringify(E)} + ".collection.yaml"))] };
		},
		check({ ws }) {
			const out = [];
			for (const r of entries(ws)) {
				if (r.fields.status === "cleared") out.push({ file: ${JSON.stringify(E)} + "/" + r.id, message: "cleared at " + r.fields.amount, warning: true });
				if (r.fields.name === "flagged row") out.push({ file: ${JSON.stringify(E)} + "/" + r.id, message: "flagged, qty " + r.fields.qty });
			}
			return out;
		},
		next({ ws, collection, ids }) {
			if (collection !== ${JSON.stringify(E)}) return [];
			const s = new dt.Store(ws);
			return ids.map(id => ({ id, text: "amount " + s.read(collection, id).fields.amount + ", key " + s.read(collection, id).fields.key }));
		},
		doctor({ ws }) {
			const all = entries(ws);
			return [{ label: "entries", state: all.length ? "ok" : "warn", detail: all.length + " rows, " + all.filter(r => r.fields.ok).length + " ok" }];
		},
	};
}
`
function installExtension(root: string): void {
  const dir = path.join(root, "node_modules", "ledger-kit")
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "ledger-kit", version: "1.0.0", dreamteamer: { extension: "./ext.js" } })
  )
  fs.writeFileSync(path.join(dir, "ext.js"), EXTENSION)
}
function writeKeeper(root: string, format: string): void {
  const mod = path.join(root, "modules", "keeper")
  fs.mkdirSync(path.join(mod, "collections"), { recursive: true })
  fs.writeFileSync(
    path.join(mod, "package.json"),
    JSON.stringify({ name: "keeper", version: "1.0.0", dreamteamer: {} }, null, "\t")
  )
  fs.writeFileSync(path.join(mod, "collections", `${V}.collection.yaml`), dump({ name: V, ...visits(format) }))
  git(mod, ["init", "-q"])
  git(mod, ["config", "user.email", "test@example.invalid"])
  git(mod, ["config", "user.name", "dreamteamer test"])
  git(mod, ["add", "-A"])
  seedCommit(mod, "keeper")
}
/**
 * A commit in the module's own repository, dated well before the workspace's: `changes --since <sha>`
 * reads another repository from the sha's DATE, and two commits in one second would make the twins'
 * answers depend on the clock.
 */
const seedCommit = (cwd: string, msg: string): void => {
  const at = "2026-01-01T00:00:00+00:00"
  const env = { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }
  execFileSync("git", ["commit", "-qm", msg], { cwd, env, stdio: "ignore" })
}
const EXPORTS_FILE = "dreamteamer-exports.json"
function build(format: string): Fixture {
  const fx = workspace({ namespaces: ["ledger"], collections: collections(format), compile: false })
  installExtension(fx.root)
  writeKeeper(fx.root, format)
  const pkgFile = path.join(fx.root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.name = "twin-pkg"
  pkg.dependencies = { ...pkg.dependencies, "ledger-kit": "1.0.0" }
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  fx.ws.pkg = pkg
  const out = compileQuietly(fx.ws)
  assert.equal(out.code, 0, out.stdout.join("\n"))
  installRowsMerge(fx.root) // what `dt install` registers in a clone holding row collections
  // another workspace holds `people/outsider-a` and `-b`; this one's manifest vouches for both
  fs.writeFileSync(
    path.join(fx.root, EXPORTS_FILE),
    serializeExports({
      people: {
        "outsider-a": { label: "Outsider A", from: "far-pkg" },
        "outsider-b": { label: "Outsider B", from: "far-pkg" },
      },
    })
  )
  const f = { ...fx, store: new Store(fx.ws), dt: (...a: string[]) => dt(fx.root, ...a) }
  seed(f)
  return f
}
function seed(fx: Fixture) {
  const s = fx.store
  for (const n of ["person-a", "person-b"]) s.add("people", { name: n })
  s.add("docs", { name: "memo", notes: "Some prose.\n\nA second paragraph." })
  s.add(P, { name: "p-mar", date: "2026-03-01" })
  s.add(P, { name: "p-apr", date: "2026-04-01" })
  for (const n of ["one", "two"]) s.add("ledger/scraps", { name: n, date: "2026-03-05" })
  for (const [n, at] of [
    ["s1", "2026-03-15T10:00:00+02:00"],
    ["s2", "2026-04-01T00:30:00+02:00"], // filed under April, an instant in March
    ["s3", "2026-04-10T10:00:00+02:00"],
    ["s4", "2026-03-31T23:30:00-05:00"], // filed under March, an instant in April
  ])
    s.add("ledger/stamps", { name: n, at })
  for (let i = 1; i <= 8; i++) {
    const m = i <= 5 ? "03" : "04"
    s.add(
      E,
      {
        name: `row ${i}`,
        date: `2026-${m}-1${i}`,
        at: `2026-${m}-1${i}T0${i}:30:00+02:00`,
        amount: `${i * 10}.50`,
        qty: i,
        ok: i % 2 === 0,
        status: i % 2 ? "open" : "cleared",
        key: `k-${i}`,
        owner: `people/${i % 2 ? "person-a" : "person-b"}`,
        papers: [`${P}/2026-${m}/p-${m === "03" ? "mar" : "apr"}`],
        ...(i > 1 ? { pair: `${E}/2026-${i - 1 <= 5 ? "03" : "04"}/t${i - 1}` } : {}),
        ...(i % 3 === 0 ? { tags: ["a,b", "x"], note: 'two\nlines, "quoted"', docs: ["docs/memo"], rate: i / 3 } : {}),
        ...(i === 4
          ? {
              meta: { z: 1, a: { deep: true } },
              counts: { apples: 2, pears: 0 },
              box: { w: 2, h: 3 },
              either: "docs/memo",
              any: "people/person-a",
            }
          : {}),
        ...(i === 7 ? { any: "people/outsider-a" } : {}),
      },
      { id: `2026-${m}/t${i}` }
    )
  }
  s.add(V, { name: "v1", date: "2026-03-02" })
  fx.git(["add", "-A"])
  fx.git(["commit", "-qm", "seed"])
  git(path.join(fx.root, "modules", "keeper"), ["add", "-A"])
  seedCommit(path.join(fx.root, "modules", "keeper"), "seed")
}
const base = { yaml: null as Fixture | null, csv: null as Fixture | null }
const twins = (): { y: Fixture; c: Fixture } => {
  base.yaml ??= build("yaml")
  base.csv ??= build("csv")
  return { y: copyWorkspace(base.yaml), c: copyWorkspace(base.csv) }
}

const sortKeys = v =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .filter(k => !["$file", "$repo", "created", "last_modified"].includes(k))
            .sort()
            .map(k => [k, sortKeys(v[k])])
        )
      : v
/**
 * Output with what must differ between a file and a row taken out: hashes, timestamps, and WHERE a
 * record is. A file record is named by its path (`data/ledger/entries/2026-03/t1.entry.yaml`) and a row
 * by its file and line (`data/ledger/entries/2026-03.entry.csv:3`); both become `<file>`. A message that
 * names the record by its ID names it the same in both, and is compared as it is.
 */
const norm = (s: string) => {
  const t = s
    .replace(/\b[0-9a-f]{7,40}\b/g, "<sha>")
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})/g, "<ts>")
    // WHERE a record is: a file record's path, a row's file and line, are both `<file>`
    .replace(/(?:modules\/keeper\/)?data\/(?:ledger\/\S+?|visits\/\S+?)\.(?:yaml|md|csv)(:\d+)?/g, "<file>")
  try {
    return JSON.stringify(sortKeys(JSON.parse(t)))
  } catch {
    return (
      t
        // a refusal lists who references a record: files by their path, rows by their id (plan A8)
        .replace(/^(\s+)(?:ledger|visits)\/\S+$/gm, "$1<file>")
        // `add` prints where the record went: a file's path spells its id, a row's file is followed by it
        .replace(/<file> — (?:ledger|visits)\/\S+/g, "<file>")
        // a rewrite counts the records it changed: files, or files and rows
        .replace(/(\d+) file\(s\) and (\d+) row\(s\)/g, (_, a, b) => `${Number(a) + Number(b)} file(s)`)
        .replace(/across (\d+) row\(s\)/g, "across $1 file(s)")
        // what exists for row collections only: the merge line compile keeps in .gitattributes, and
        // doctor's board for the merge driver `dt install` registers
        .replace(/^✔ \S+ now merges row files by row\n/gm, "")
        .replace(/^row collections — READY\n(?: {2}.*\n)*\n?/m, "")
        .replace(/[ \t]+/g, " ")
        .trim()
    )
  }
}
const SNAP = ["people", "docs", P, E, "ledger/slips", "ledger/scraps", "ledger/stamps", V]
/** Every record of the workspace, typed, by id — read in process, so a broken row file shows as such. */
function snapshot(root: string): string {
  const out: Record<string, unknown> = {}
  let s: Store
  try {
    s = new Store({ root })
  } catch (e) {
    return `no store: ${e.message.split("\n")[0]}`
  }
  for (const c of s.descriptors.keys()) {
    if (!SNAP.includes(c)) continue
    try {
      out[c] = [...s.readAll(c)].map(r => [r.id, sortKeys(r.fields)]).sort(([a], [b]) => (a < b ? -1 : 1))
    } catch (e) {
      out[c] = `unreadable: ${e.message.split("\n")[0].slice(0, 80)}`
    }
  }
  out.exports = fs.existsSync(path.join(root, EXPORTS_FILE)) ? JSON.parse(text(path.join(root, EXPORTS_FILE))) : null
  return JSON.stringify(out)
}
function rowFilesOk(root: string): string {
  const s = new Store({ root })
  for (const c of [P, E, "ledger/slips", "ledger/scraps", "ledger/stamps", V]) {
    if (!s.descriptors.has(c)) continue
    const d = s.descriptor(c)
    const dir = s.dir(d)
    if (!fs.existsSync(dir) || !isRows(d)) continue
    for (const f of fs
      .readdirSync(dir, { recursive: true })
      .map(String)
      .filter(f => f.endsWith(".csv"))) {
      const t = fs.readFileSync(path.join(dir, f), "utf8")
      try {
        decodeRows(t, columnsOf(d))
        if (!isCanonical(t, columnsOf(d))) return `${f} is not canonical`
      } catch (e) {
        return `${f}: ${e.message.split("\n")[0]}`
      }
    }
  }
  return "ok"
}
const args = (fx: Fixture, a: string[]) =>
  a.map(x => (typeof x === "string" && x.startsWith("@") ? fx.git(["rev-parse", "--short", x.slice(1)]) : x))

/** Empty one inverse field of one record, behind the engine's back, the same in both formats. */
function blankMirror(w: Fixture, collection: string, id: string, field: string) {
  const s = new Store({ root: w.root })
  const d = s.descriptor(collection)
  if (isRows(d)) {
    const file = fileOfRow(s.dir(d), d, id)
    const row = readRow(d, file, id)
    delete row[field]
    writeRow(d, file, id, row, undefined)
  } else {
    const file = s.read(collection, id).file
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(new RegExp(`^${field}:\\n(  - .*\\n)+`, "m"), ""))
  }
}
/** Rewrite the source of `collection`, without compiling. */
function editDescriptor(w: Fixture, collection: string, fn: (src: string) => string) {
  const file = path.join(w.root, "modules", "default", "collections", `${collection}.collection.yaml`)
  fs.writeFileSync(file, fn(fs.readFileSync(file, "utf8")))
}
/** A command bound to the entries, with the conditions the short view prints. */
function bindCommand(w: Fixture) {
  const own = path.join(w.root, "modules", "default")
  for (const k of ["commands", "command-bindings"]) fs.mkdirSync(path.join(own, k), { recursive: true })
  fs.writeFileSync(
    path.join(own, "commands", "clear.command.md"),
    "---\nname: clear\ndescription: clear an entry\n---\n\nClear it.\n"
  )
  fs.writeFileSync(
    path.join(own, "command-bindings", "clear--entries.command-binding.yaml"),
    `command: commands/clear\ncollection: collections/${E}\nscope: record\navailable_when:\n  status:\n    _eq: open\n`
  )
  assert.equal(compileQuietly({ root: w.root, pkg: w.ws.pkg }).code, 0)
}
/** Declare `collection` in the other format and compile, leaving its records where they are. */
function flipFormat(w: Fixture, collection: string) {
  const file = path.join(w.root, "modules", "default", "collections", `${collection}.collection.yaml`)
  const src = fs.readFileSync(file, "utf8")
  fs.writeFileSync(
    file,
    /format: csv/.test(src) ? src.replace("format: csv", "format: yaml") : src.replace("format: yaml", "format: csv")
  )
  w.git(["add", "-A"])
  w.git(["commit", "-qm", "flip the format"])
  assert.equal(compileQuietly({ root: w.root, pkg: w.ws.pkg }).code, 0)
}

// ---------------------------------------------------------------- the cases
const ADD9 = [
  "add",
  E,
  "--name",
  "row 9",
  "--date",
  "2026-03-30",
  "--amount",
  "9.99",
  "--papers",
  `${P}/2026-03/p-mar`,
  "--owner",
  "people/person-a",
  "--id",
  "2026-03/t9",
]
const SET2 = ["set", `${E}/2026-03/t2`, "status=open", "qty=22"]
const COMMIT = (m: string) => ["commit", "-m", m]
type Case = {
  id: string
  cmd: string[]
  pre?: string[][]
  setup?: (w: Fixture) => void
  /** the control must change the data */
  changes?: boolean
  /** both must refuse, the control included */
  refuses?: boolean
  /** the control must say this */
  says?: RegExp
  discriminates?: boolean
  expectIds?: string[]
  commits?: number
  /** the module's repository must gain this many commits */
  moduleCommits?: number
}
const C: Case[] = []
const add = (id: string, cmd: string[], opts: Omit<Case, "id" | "cmd"> = {}) => C.push({ id, cmd, ...opts })

// read
add("list", ["list", E, "--json"])
add("list-sort", ["list", E, "--sort", "-qty", "--json"])
add("list-filter", ["list", E, "--filter", "owner=people/person-a", "--json"])
add("list-plain", ["list", E])
add("get", ["get", `${E}/2026-03/t4`, "--json"])
add("values", ["values", E, "status"])
add("values-limit", ["values", E, "key", "--limit", "3"])
add("relations", ["relations", E])
add("next", ["next", `${E}/2026-03/t3`], { says: /amount 30\.50, key k-3/ })
add("next-json", ["next", `${E}/2026-03/t3`, "--json"], { says: /amount 30\.50/ })
add("resolve", ["resolve", `${E}/2026-03/t3`, "note"])
add("get-inverse-on-yaml", ["get", "people/person-a", "--json"])
add("get-inverse-on-md", ["get", "docs/memo", "--json"])
add("get-inverse-on-row", ["get", `${P}/2026-03/p-mar`, "--json"])
add("status", ["status"], { pre: [ADD9, SET2], says: /pending/ })
add("compile", ["compile"], { says: /analyze saw name,date,at \| name,date,at/ })
add("compile-capital-use-when", ["compile"], {
  setup: w => editDescriptor(w, E, src => `use_when: Writing one down.\n${src}`),
  says: /collection ledger\/entries: use_when starts with a capital \("Writing …"\)/,
})
for (const other of ["json", "module=default"])
  add(`get-collection-full-with-${other.split("=")[0]}`, ["get", `collections/${E}`, "--full", `--${other}`], {
    refuses: true,
    says: /--full prints the compiled file as it is/,
  })
add("doctor", ["doctor"], { says: /entries {2}8 rows, 4 ok/ })
add("check-clean", ["check"], { says: /cleared at 20\.50.*\n(.*\n)*.*0 violations/ })
add("check-extension-violation", ["check"], {
  pre: [["set", `${E}/2026-03/t1`, "name=flagged row"]],
  refuses: true,
  says: /flagged, qty 1 \(ledger-kit\)/,
})
// one case per filter operator, generated
const WHERE = {
  _eq: { qty: { _eq: 3 } },
  _neq: { qty: { _neq: 3 } },
  _ieq: { name: { _ieq: "ROW 3" } },
  _nieq: { name: { _nieq: "ROW 3" } },
  _lt: { qty: { _lt: 4 } },
  _lte: { date: { _lte: "2026-03-13" } },
  _gt: { at: { _gt: "2026-03-14T00:00:00+02:00" } },
  _gte: { qty: { _gte: 6 } },
  _in: { status: { _in: ["cleared"] } },
  _nin: { status: { _nin: ["cleared"] } },
  _null: { rate: { _null: true } },
  _nnull: { rate: { _nnull: true } },
  _empty: { tags: { _empty: true } },
  _nempty: { tags: { _nempty: true } },
  _contains: { note: { _contains: "quoted" } },
  _ncontains: { name: { _ncontains: "3" } },
  _icontains: { name: { _icontains: "ROW 1" } },
  _starts_with: { key: { _starts_with: "k-1" } },
  _istarts_with: { key: { _istarts_with: "K-2" } },
  _ends_with: { key: { _ends_with: "-3" } },
  _iends_with: { name: { _iends_with: "W 7" } },
  _between: { date: { _between: ["2026-03-12", "2026-03-14"] } },
  _nbetween: { qty: { _nbetween: [2, 6] } },
  _regex: { name: { _regex: "^row [12]$" } },
  _and: { _and: [{ ok: true }, { qty: { _gte: 4 } }] },
  _or: { _or: [{ qty: 1 }, { qty: 8 }] },
}
for (const [op, where] of Object.entries(WHERE))
  add(`where${op}`, ["list", E, "--where", JSON.stringify(where), "--json"], { discriminates: true })
// one case per field type: set a value, read it back typed
const VALUE = {
  string: ["name", "renamed row"],
  markdown: ["note", "a *note*, with a comma"],
  html: ["page", "<p>hi, there</p>"],
  boolean: ["ok", "true"],
  integer: ["qty", "41"],
  number: ["rate", "2.5"],
  date: ["date", "2026-03-19"],
  datetime: ["at", "2026-03-19T10:00:00+02:00"],
  url: ["link", "https://example.invalid/a?b=1,2"],
  email: ["mail", "someone@example.invalid"],
  reference: ["any", "docs/memo"],
  "<collection>": ["owner", "people/person-b"],
  "<union>": ["either", "people/person-a"],
}
for (const [type, [field, value]] of Object.entries(VALUE))
  add(`type:${type}`, ["set", `${E}/2026-03/t1`, `${field}=${value}`], { changes: true })
add("type:object", ["get", `${E}/2026-03/t4`, "--json"]) // seeded with maps and an object; `dt set` takes neither inline
add("type:many", ["set", `${E}/2026-03/t1`, "tags=one", "tags=two, with a space"], { changes: true })
// validation keys: each violation must be refused the same way
const VIOLATION = {
  required: ["add", E, "--date", "2026-03-01", "--amount", "1.00", "--papers", `${P}/2026-03/p-mar`],
  enum: ["set", `${E}/2026-03/t1`, "status=nope"],
  pattern: ["set", `${E}/2026-03/t1`, "amount=12"],
  minimum: ["set", `${E}/2026-03/t1`, "qty=-1"],
  maximum: ["set", `${E}/2026-03/t1`, "qty=1000"],
  minLength: ["set", `${E}/2026-03/t1`, "name=x"],
  maxLength: ["set", `${E}/2026-03/t1`, `name=${"x".repeat(41)}`],
  minItems: ["set", `${E}/2026-03/t1`, "papers="],
  maxItems: ["set", `${E}/2026-03/t1`, ...["a", "b", "c", "d"].map(() => `papers=${P}/2026-03/p-mar`)],
  const: ["set", `${E}/2026-03/t1`, "kind=other"],
  unique: ["set", `${E}/2026-03/t1`, "key=k-2"],
  type: ["set", `${E}/2026-03/t1`, "qty=many"],
  mirror_of: ["set", `${P}/2026-03/p-mar`, `entries=${E}/2026-04/t8`],
  derived: ["set", `${E}/2026-03/t1`, "created=2020-01-01T00:00:00+02:00"],
  virtual: ["set", `${E}/2026-03/t1`, "id=other"],
}
for (const [key, cmd] of Object.entries(VIOLATION)) add(`key:${key}`, cmd, { refuses: true })
add(
  "key:default",
  [
    "add",
    E,
    "--name",
    "defaulted",
    "--date",
    "2026-03-02",
    "--amount",
    "1.00",
    "--papers",
    `${P}/2026-03/p-mar`,
    "--id",
    "2026-03/d1",
  ],
  { changes: true }
)
add("key:soft", ["set", `${E}/2026-03/t1`, "maybe=people/nobody-here"], { changes: true })
add("key:deprecated", ["set", `${E}/2026-03/t1`, "old=still stored"], { changes: true })
add("key:sensitive", ["set", `${E}/2026-03/t1`, "secret=kept, as any value"], { changes: true })
add("key:passthrough", ["set", `${E}/2026-03/t1`, "ext-key=spelled outside"], { changes: true })
add("key:many", ["set", `${E}/2026-03/t1`, `docs=docs/memo`], { changes: true })
add("key:on_delete", ["rm", "people/person-b"], { changes: true })
add("key:fields", ["get", `${E}/2026-03/t4`, "--json"])
// write
add("add", ADD9, { changes: true })
add(
  "add-new-month",
  [
    "add",
    E,
    "--name",
    "row 10",
    "--date",
    "2026-07-01",
    "--amount",
    "1.00",
    "--papers",
    `${P}/2026-04/p-apr`,
    "--id",
    "2026-07/t10",
  ],
  { changes: true }
)
add(
  "add-dangling-ref",
  ["add", E, "--name", "bad", "--date", "2026-03-01", "--amount", "1.00", "--papers", `${P}/2026-03/nope`],
  { refuses: true }
)
add(
  "add-duplicate-id",
  [
    "add",
    E,
    "--name",
    "again",
    "--date",
    "2026-03-02",
    "--amount",
    "1.00",
    "--papers",
    `${P}/2026-04/p-apr`,
    "--id",
    "2026-03/t2",
  ],
  { refuses: true }
)
add(
  "add-same-local-id-other-file",
  [
    "add",
    E,
    "--name",
    "again",
    "--date",
    "2026-05-02",
    "--amount",
    "1.00",
    "--papers",
    `${P}/2026-04/p-apr`,
    "--id",
    "2026-05/t2",
  ],
  { changes: true }
)
add(
  "add-id-from-template",
  ["add", E, "--name", "From Template", "--date", "2026-06-09", "--amount", "1.00", "--papers", `${P}/2026-04/p-apr`],
  { changes: true }
)
const ADD_FLAT = [
  "add",
  E,
  "--name",
  "no file",
  "--date",
  "2026-06-09",
  "--amount",
  "1.00",
  "--papers",
  `${P}/2026-04/p-apr`,
  "--id",
  "flat",
]
add("rename-to-another-file", ["rename", `${E}/2026-03/t1`, "2026-04/t1"], { changes: true })
add("rename-referenced-to-another-file", ["rename", `${P}/2026-03/p-mar`, "2026-05/p-mar"], { changes: true })
add("list-unsorted-with-an-id-that-extends-another", ["list", E, "--json"], {
  pre: [
    [
      "add",
      E,
      "--name",
      "row 1b",
      "--date",
      "2026-03-02",
      "--amount",
      "1.00",
      "--papers",
      `${P}/2026-03/p-mar`,
      "--id",
      "2026-03/t1-b",
    ],
  ],
})
add("get-by-path-id", ["get", `${E}/2026-04/t7`, "--json"])
add("list-by-id-prefix", ["list", E, "--where", JSON.stringify({ id: { _starts_with: "2026-04/" } }), "--json"], {
  discriminates: true,
})
add("set", SET2, { changes: true })
add("set-month", ["set", `${E}/2026-03/t4`, "date=2026-04-28"], { changes: true })
add("set-clear", ["set", `${E}/2026-03/t3`, "note="], { changes: true })
add("set-mirror-moves", ["set", `${E}/2026-03/t4`, `papers=${P}/2026-04/p-apr`], { changes: true })
add("rm-restricted", ["rm", `${P}/2026-04/p-apr`], { refuses: true })
add("rm-force", ["rm", `${E}/2026-03/t3`, "--force"], { changes: true })
add("rm-last-of-month", ["rm", `${E}/2026-07/t10`], {
  changes: true,
  pre: [
    [
      "add",
      E,
      "--name",
      "row 10",
      "--date",
      "2026-07-01",
      "--amount",
      "1.00",
      "--papers",
      `${P}/2026-04/p-apr`,
      "--id",
      "2026-07/t10",
    ],
  ],
})
add("rename", ["rename", `${E}/2026-03/t1`, "2026-03/t1-renamed"], { changes: true })
add("rename-referenced-yaml", ["rename", "people/person-a", "person-a-renamed"], { changes: true })
add("rename-referenced-row", ["rename", `${P}/2026-03/p-mar`, "2026-03/p-march"], { changes: true })
add("relations-rebuild-rows", ["relations", "rebuild", P], {
  changes: true,
  setup: w => blankMirror(w, P, "2026-03/p-mar", "entries"),
  says: /rebuilt 1 record/,
})
add("relations-rebuild-yaml", ["relations", "rebuild", "people"], {
  changes: true,
  setup: w => blankMirror(w, "people", "person-b", "entries"),
  says: /rebuilt 1 record/,
})
// a row names `people/outsider-a`, which another workspace holds; nothing names `-b`: exports keeps
// the first, drops the second
add("exports", ["exports"], { says: /outsider-b/ })
add("exports-check", ["check"], { says: /1 reference to 1 record outside this workspace.*people\/outsider-a/ })
// a collection declared in the other format, then relocated: files become rows, and rows files
add("relocate-format", ["relocate", E], { setup: w => flipFormat(w, E), says: /relocated|record\(s\)/ })
add("relocate-format-then-check", ["check"], {
  setup: w => {
    flipFormat(w, E)
    assert.equal(w.dt("relocate", E).code, 0)
  },
  says: /0 violations/,
})
const INIT = ["reorder", E, "--init"]
add("reorder-init", INIT, { changes: true })
add("reorder-top", ["reorder", `${E}/2026-03/t5`, "--top"], { changes: true, pre: [INIT] })
add("reorder-after", ["reorder", `${E}/2026-03/t2`, "--after", "2026-04/t7"], { changes: true, pre: [INIT] })
add("reorder-bottom", ["reorder", `${E}/2026-03/t1`, "--bottom"], { changes: true, pre: [INIT] })
add("list-sort-rank", ["list", E, "--sort", "rank", "--json"], {
  pre: [INIT, ["reorder", `${E}/2026-03/t5`, "--top"], ["reorder", `${E}/2026-03/t2`, "--after", "2026-04/t7"]],
})
add(
  "month-by-instant-lte",
  ["list", "ledger/stamps", "--where", JSON.stringify({ at: { _lte: "2026-03-31T23:59:59Z" } }), "--json"],
  { expectIds: ["2026-03/s1", "2026-04/s2"] }
)
add(
  "month-by-instant-gte",
  ["list", "ledger/stamps", "--where", JSON.stringify({ at: { _gte: "2026-04-01T00:00:00Z" } }), "--json"],
  { expectIds: ["2026-03/s4", "2026-04/s3"] }
)
add(
  "month-by-instant-between",
  [
    "list",
    "ledger/stamps",
    "--where",
    JSON.stringify({ at: { _between: ["2026-03-31T22:00:00Z", "2026-04-01T05:00:00Z"] } }),
    "--json",
  ],
  { expectIds: ["2026-03/s4", "2026-04/s2"] }
)
// git
add("commit-dry-run", ["commit", "--dry-run"], { pre: [ADD9, SET2] })
add("commit-all", COMMIT("all"), { pre: [ADD9, SET2], commits: 1 })
add("commit-collection", ["commit", E, "-m", "entries"], { pre: [ADD9, SET2], commits: 1 })
add("commit-one-of-two", ["commit", `${E}/2026-03/t2`, "-m", "set t2"], { pre: [SET2], commits: 1 })
add("commit-subject", ["commit", `${E}/2026-03/t2`], { pre: [SET2], commits: 1, says: /set 2026-03\/t2/ })
add("changes", ["changes"], { pre: [ADD9, SET2] })
add("changes-since", ["changes", "--since", "HEAD~1"], { pre: [ADD9, SET2, COMMIT("all")] })
add("changes-json", ["changes", "--since", "HEAD~1", "--json"], { pre: [ADD9, SET2, COMMIT("all")] })
add("history", ["history", `${E}/2026-03/t2`], { pre: [SET2, COMMIT("set t2"), ADD9, COMMIT("add t9")] })
add("history-json", ["history", `${E}/2026-03/t2`, "--json"], {
  pre: [SET2, COMMIT("set t2"), ADD9, COMMIT("add t9")],
})
add("diff", ["diff", `${E}/2026-03/t2`], { pre: [SET2, COMMIT("set t2"), ADD9, COMMIT("add t9")] })
add("revert", ["revert", `${E}/2026-03/t2`, "--hash", "@HEAD~1"], { changes: true, pre: [SET2, COMMIT("set t2")] })
// the module's own repository
add("owner:module-add", ["add", V, "--name", "v2", "--date", "2026-04-02"], { changes: true })
add("owner:module-list", ["list", V, "--json"])
add("owner:module-commit", ["commit", V, "-m", "visits"], {
  pre: [["add", V, "--name", "v2", "--date", "2026-04-02"]],
  moduleCommits: 1,
})
// schema
add("add-field", ["add-field", E, "--name", "extra", "--type", "string"])
add("add-field-then-set", ["set", `${E}/2026-03/t1`, "extra=filled"], {
  pre: [["add-field", E, "--name", "extra", "--type", "string"]],
  changes: true,
})
add("set-field", ["set-field", E, "--name", "qty", "--description", "how many"])
add("rename-field", ["rename-field", E, "--name", "note", "--to", "remark"], { changes: true })
add("rm-field", ["rm-field", E, "--name", "qty"], { changes: true })
add("rename-value", ["rename-value", E, "status", "open", "pending"], { changes: true })
add("rename-collection", ["rename", `collections/${P}`, "ledger/slips"], { changes: true })
add("rm-collection", ["rm", "collections/ledger/scraps", "--force"], { changes: true })

// ---------------------------------------------------------------- what each inventory item is
type Class = { status: "same" | "refused"; cases: string[] } | { status: "na"; why: string }
const S = (status: "same" | "refused", ...cases: string[]): Class => ({ status, cases })
const NA = (why: string): Class => ({ status: "na", why })
const CLASS: Record<string, Record<string, Class>> = {
  verb: {
    list: S(
      "same",
      "list",
      "list-unsorted-with-an-id-that-extends-another",
      "list-by-id-prefix",
      "list-sort",
      "list-filter",
      "list-plain",
      "month-by-instant-lte",
      "month-by-instant-gte",
      "month-by-instant-between",
      "owner:module-list"
    ),
    get: S(
      "same",
      "get",
      "get-by-path-id",
      "get-inverse-on-row",
      "get-inverse-on-yaml",
      "get-inverse-on-md",
      "get-collection",
      "get-collection-add-line"
    ),
    values: S("same", "values", "values-limit"),
    next: S("same", "next", "next-json"),
    resolve: S("same", "resolve"),
    relations: S("same", "relations", "relations-rebuild-rows", "relations-rebuild-yaml"),
    add: S(
      "same",
      "add",
      "add-new-month",
      "add-dangling-ref",
      "add-duplicate-id",
      "add-same-local-id-other-file",
      "add-id-from-template",
      "owner:module-add"
    ),
    set: S("same", "set", "set-month", "set-clear", "set-mirror-moves"),
    rm: S("same", "rm-force", "rm-last-of-month", "key:on_delete", "rm-restricted"),
    rename: S(
      "same",
      "rename",
      "rename-collection",
      "rename-to-another-file",
      "rename-referenced-yaml",
      "rename-referenced-row",
      "rename-referenced-to-another-file"
    ),
    check: S("same", "check-clean", "check-extension-violation", "exports-check"),
    exports: S("same", "exports"),
    status: S("same", "status"),
    compile: S("same", "compile", "compile-capital-use-when", "agent-files"),
    doctor: S("same", "doctor"),
    fmt: NA("formats descriptor and mixin sources; reads no record"),
    relocate: S("same", "relocate-format", "relocate-format-then-check"),
    reorder: S("same", "reorder-init", "reorder-top", "reorder-after", "reorder-bottom", "list-sort-rank"),
    commit: S(
      "same",
      "commit-dry-run",
      "commit-all",
      "commit-collection",
      "commit-one-of-two",
      "commit-subject",
      "owner:module-commit"
    ),
    changes: S("same", "changes", "changes-since", "changes-json"),
    history: S("same", "history", "history-json"),
    diff: S("same", "diff"),
    revert: S("same", "revert"),
    "add-field": S("same", "add-field", "add-field-then-set"),
    "set-field": S("same", "set-field"),
    "rm-field": S("same", "rm-field"),
    "rename-field": S("same", "rename-field"),
    "rename-value": S("same", "rename-value"),
    "merge-file": NA(
      "plumbing git runs on the three texts of ONE row file (`%O %A %B`); it opens no workspace, and a file collection has no such file to hand it. What it must equal is one file per record merged by git: the 30 collision scenarios (rows-lazy-counts) and the real `git merge` runs (rows-merge-driver) assert that"
    ),
    init: NA("makes a workspace; reads no record"),
    install: NA(
      "installs modules and compiles; reads no record (the merge driver it registers is rows-merge-driver's)"
    ),
    update: NA("updates modules; reads no record"),
    setup: NA("module setup units; reads no record"),
    env: NA("per-machine variables; reads no record"),
    run: NA("runs a module's script; what that script reads is the module's"),
    help: NA("prints the command surface"),
    version: NA("prints the version"),
    "--version": NA("prints the version"),
    "-v": NA("prints the version"),
    schema: NA("retired spelling; answers with its replacement"),
    ensure: NA("retired spelling; answers with its replacement"),
    "update-field": NA("retired spelling of set-field"),
    "remove-field": NA("retired spelling of rm-field"),
    commands: NA("retired spelling of next"),
  },
  type: {
    ...Object.fromEntries(Object.keys(VALUE).map(t => [t, S("same", `type:${t}`)])),
    object: S("same", "type:object"),
    map: S("same", "type:object", "api:map-values"),
    position: S("same", "reorder-init", "list-sort-rank"),
  },
  operator: Object.fromEntries(Object.keys(WHERE).map(op => [op, S("same", `where${op}`)])),
  "field-key": {
    ...Object.fromEntries(Object.keys(VIOLATION).map(k => [k, S("same", `key:${k}`)])),
    default: S("same", "key:default"),
    soft: S("same", "key:soft"),
    deprecated: S("same", "key:deprecated"),
    sensitive: S("same", "key:sensitive"),
    passthrough: S("same", "key:passthrough"),
    values: S("same", "api:map-values"),
    many: S("same", "key:many", "type:many"),
    on_delete: S("same", "key:on_delete"),
    fields: S("same", "key:fields"),
    body: S("refused", "compile:body"),
    title: NA("a label; nothing is stored"),
    description: NA("documentation; nothing is stored"),
    examples: NA("documentation; nothing is stored"),
    display: NA("presentation; nothing is stored"),
    item_title: NA("presentation of an object list; nothing is stored"),
  },
  "storage-key": {
    format: S("same", "list", "relocate-format"),
    path: S("same", "list"),
    suffix: S("same", "get-inverse-on-row"),
    shape: S("refused", "compile:folder"),
    under: S("refused", "compile:under", "compile:parent-of-placed"),
    entry: NA("names the file inside a folder record; a row collection has no folder (see shape)"),
    accept: S("refused", "compile:accept"),
    max_bytes: S("refused", "compile:max-bytes"),
    owner: S("same", "owner:module-add", "owner:module-list", "owner:module-commit"),
  },
  "get-collection-flag": {
    full: S("same", "get-collection-full", "get-collection-full-with-json", "get-collection-full-with-module"),
    json: S("same", "get-collection-json"),
    module: S("same", "get-collection-module"),
  },
  "extension-key": Object.fromEntries(
    INVENTORY["extension-key"].map(k => [
      k,
      k === "check"
        ? S("same", "check-clean", "check-extension-violation", "api:contributedViolations")
        : k === "next"
          ? S("same", "next", "next-json", "api:contributedNotes")
          : k === "doctor"
            ? S("same", "doctor")
            : k === "analyze"
              ? S("same", "compile")
              : NA("contributes commands, sources, harness files or setup; reads no record itself"),
    ])
  ),
}
// the public API: the names that read, write or locate a record are classified; the rest read none
const API: Record<string, Class> = {
  Store: S("same", "list", "add", "set", "rm-force", "rename"),
  check: S("same", "check-clean"),
  distinctValues: S("same", "values"),
  matchesFilter: S("same", "where_and"),
  sortRows: S("same", "list-sort"),
  compareValues: S("same", "list-sort"),
  recordResolver: S("same", "next"),
  commandsFor: S("same", "next"),
  relationsOf: S("same", "relations"),
  mirrorOf: S("same", "relations"),
  mirrorsOf: S("same", "relations"),
  storageOf: S("same", "list"),
  storedFieldsOf: S("same", "list"),
  fieldsOf: S("same", "list"),
  authoredFieldsOf: S("same", "api:authoredFieldsOf", "get-collection-json"),
  jsonSchemaOf: S("same", "key:pattern"),
  requiredOf: S("same", "key:required"),
  targetsOf: S("same", "relations"),
  isSoft: S("same", "key:soft"),
  idsOf: S("same", "add"),
  parseRef: S("same", "get"),
  splitRef: S("same", "get"),
  renameCollection: S("same", "rename-collection"),
  moveCollection: S("same", "rename-collection"),
  updateField: S("same", "set-field"),
  commitPending: S("same", "api:commitPending"),
  composeSubject: S("same", "commit-subject"),
  deriveEvents: S("same", "changes-since"),
  pathToRecord: S("same", "changes-since"),
  diffRows: S("same", "changes-since"),
  history: S("same", "history"),
  historyDiff: S("same", "diff"),
  addField: S("same", "add-field"),
  removeField: S("same", "rm-field"),
  removeFieldPlan: S("same", "rm-field"),
  renameField: S("same", "rename-field"),
  renameFieldPlan: S("same", "rename-field"),
  renameValue: S("same", "rename-value"),
  renameValuePlan: S("same", "rename-value"),
  removeCollection: S("same", "rm-collection"),
  readRow: S("same", "api:readRow-writeRow"),
  writeRow: S("same", "api:readRow-writeRow"),
  parseRecord: S("refused", "api:parseRecord"),
  parseRecordText: S("refused", "api:parseRecordText"),
  serialize: S("refused", "api:serialize"),
  idFromRecordPath: S("refused", "api:idFromRecordPath"),
  atomicWrite: NA(
    "writes bytes to a path; it is the caller that must not hand it one record for a row file — see serialize"
  ),
  bodyField: S("refused", "compile:body"),
  bodyFieldOf: S("refused", "compile:body"),
  isBinary: NA("file records are their own format; a row collection is never binary"),
  placementKey: S("same", "reorder-top", "reorder-after"),
  positionFieldOf: S("same", "reorder-top", "reorder-after"),
  keyBetween: S("same", "reorder-top", "reorder-after"),
  renderDisplay: S("same", "api:renderDisplay"),
  presentation: NA(
    "reads descriptors, never a record; a row collection's descriptor differs from its twin's in `storage` only"
  ),
  displayOf: NA("reads a descriptor's display block, never a record"),
  recordTitleOf: NA("returns a descriptor's title template, never reads a record; rendered by renderDisplay"),
  contributedNotes: S("same", "api:contributedNotes"),
  contributedViolations: S("same", "api:contributedViolations"),
}
const NOT_RECORDS =
  "CHECK_WARNINGS CompileError EXTENSION_API EnvRefusal KINDS KNOWN_OPERATORS MANAGED_BLOCKS RUNTIME_DIR SecretTemplateError aheadCount apiVersion applyNavFragments canonicalCollection childEnv compile createCollection createModule createSkill declaredExtensions describeCheckout discoverModules dumpYaml emit engineBin engineId engineRoot engineVersion ensureAllRepos ensureRepo envContext envDeclarations envStatus fieldFromFlags findWorkspace init installCommand installDrift isInternal isRuntime isSecret isSecretPath isSensitive layeredEnv listRepos loadDescriptors loadYaml looseEq moduleOf moduleRows moveUiView namespaces normalizeNamespaces openWorkspace overlaidByOf parseArgs parseEnvValues parseTemplate readEnvLayer readHookInput readManifest readNavDoc readStdin refuseHandAuthored removeEntity removeModule removeUiView renameEntity renameModule renderTemplate resolveNpm runtimeDir satisfies saveUiView setCollectionScalars setEntityFrontmatter setEnv setModule setupStatus singularOf slug slugOrHash staleness titleOf unknownOperators unresolvedPeersOf unsetEnv updateCheck userEnvPath validateNavDoc validateTemplate warnIfStale writeNavDoc"
CLASS.api = {
  ...Object.fromEntries(
    NOT_RECORDS.split(" ").map(n => [
      n,
      NA("reads or writes no record: descriptors, modules, env, nav, templates or process plumbing"),
    ])
  ),
  ...API,
}

// ---------------------------------------------------------------- running a case
type Result = {
  exit: (number | null)[]
  sameOutput: boolean
  sameData: boolean
  rowFiles: string
  controlChanged: boolean
  commits: number[]
  yaml: string
  csv: string
  outY: string
  outC: string
  vacuous?: string
  equal: boolean
}
const results = new Map<string, Result | { special: Special }>()
const head = (cwd: string) => Number(git(cwd, ["rev-list", "--count", "HEAD"]))
const keeper = (w: Fixture) => path.join(w.root, "modules", "keeper")
function runCase(k: Case): Result {
  const { y, c } = twins()
  if (k.setup) for (const w of [y, c]) k.setup(w)
  for (const p of k.pre ?? []) {
    for (const w of [y, c]) {
      const r = w.dt(...args(w, p))
      assert.equal(r.code, 0, `${k.id}: pre ${p.join(" ")}: ${r.stdout}${r.stderr}`)
    }
  }
  const before = snapshot(y.root)
  const h0 = [head(y.root), head(c.root), head(keeper(y)), head(keeper(c))]
  const ry = y.dt(...args(y, k.cmd))
  const rc = c.dt(...args(c, k.cmd))
  const outY = ry.stdout + ry.stderr
  const outC = rc.stdout + rc.stderr
  const r: Result = {
    exit: [ry.code, rc.code],
    sameOutput: norm(outY) === norm(outC),
    sameData: snapshot(y.root) === snapshot(c.root),
    rowFiles: rowFilesOk(c.root),
    controlChanged: snapshot(y.root) !== before,
    commits: [head(y.root) - h0[0], head(c.root) - h0[1], head(keeper(y)) - h0[2], head(keeper(c)) - h0[3]],
    yaml: outY.trim().split("\n").slice(0, 3).join(" | ").slice(0, 300),
    csv: outC.trim().split("\n").slice(0, 3).join(" | ").slice(0, 300),
    outY,
    outC,
    equal: false,
  }
  // THE VACUITY RULE: a case whose control could not have shown a difference proves nothing
  const NOTHING = /rebuilt 0 |\(0 entries\)|nothing to |✔ nothing|nothing pending/
  if (k.says && !k.says.test(outY)) r.vacuous = `the control did not say ${k.says}: ${r.yaml}`
  else if (!k.refuses && !k.says && NOTHING.test(outY)) r.vacuous = "the control did nothing"
  else if (k.expectIds) {
    const got = JSON.parse(ry.stdout)
      .map(x => x.id)
      .sort()
    r.vacuous = JSON.stringify(got) === JSON.stringify(k.expectIds) ? undefined : `the control listed ${got.join(",")}`
  } else if (k.discriminates) {
    const n = JSON.parse(ry.stdout).length
    r.vacuous = n === 0 || n === 8 ? `the control matched ${n} of 8 rows` : undefined
  } else if (k.refuses) r.vacuous = ry.code === 0 ? "the control did not refuse" : undefined
  else if (k.changes)
    r.vacuous =
      ry.code !== 0 ? `the control exited ${ry.code}` : !r.controlChanged ? "the control changed nothing" : undefined
  else if (k.commits) r.vacuous = r.commits[0] !== k.commits ? `the control made ${r.commits[0]} commits` : undefined
  else if (k.moduleCommits)
    r.vacuous = r.commits[2] !== k.moduleCommits ? `the control made ${r.commits[2]} module commits` : undefined
  else
    r.vacuous =
      ry.code !== 0 ? `the control exited ${ry.code}` : outY.trim() === "" ? "the control printed nothing" : undefined
  r.equal =
    r.sameOutput &&
    r.sameData &&
    r.rowFiles === "ok" &&
    r.exit[0] === r.exit[1] &&
    r.commits[0] === r.commits[1] &&
    r.commits[2] === r.commits[3]
  for (const w of [y, c]) fs.rmSync(w.root, { recursive: true, force: true })
  return r
}

/** A case that is not a CLI run: `refused` with its words, or `same` — equal, and not vacuous. */
type Special = { refused?: boolean; control?: boolean; same?: boolean; detail: string }
const tryCompile = (format: string, patch: (cols: Record<string, any>) => void) => {
  const cols = collections(format)
  patch(cols)
  try {
    const fx = workspace({ namespaces: ["ledger"], collections: cols })
    const ok = fx.out.code === 0
    fs.rmSync(fx.root, { recursive: true, force: true })
    return { ok, msg: ok ? "" : fx.out.stdout.join(" ") }
  } catch (e) {
    return { ok: false, msg: e.message }
  }
}
const compiles = (patch: (c: Record<string, any>, rows: boolean) => void, re: RegExp) => async (): Promise<Special> => {
  const control = tryCompile("yaml", cols => patch(cols, false))
  const rowsSide = tryCompile("csv", cols => patch(cols, true))
  return {
    refused: !rowsSide.ok && re.test(rowsSide.msg),
    control: control.ok,
    detail: rowsSide.ok ? "rows compiled" : rowsSide.msg.split("\n")[0].slice(0, 220),
  }
}
/** `fn` on the row twin throws, naming the row export to use. */
const throwsNaming = (fn: (s: Store) => unknown, re: RegExp) => async (): Promise<Special> => {
  const { y, c } = twins()
  let msg = ""
  try {
    fn(new Store({ root: c.root }))
  } catch (e) {
    msg = e.message
  }
  let control = true
  try {
    fn(new Store({ root: y.root }))
  } catch {
    control = false
  }
  return { refused: re.test(msg), control, detail: msg.split("\n")[0].slice(0, 200) || "did not throw" }
}
/** `fn` answers the same on both twins, and the control's answer is not empty. */
const sameOn = (fn: (w: Fixture) => unknown | Promise<unknown>) => async (): Promise<Special> => {
  const { y, c } = twins()
  const [a, b] = [JSON.stringify(sortKeys(await fn(y))), JSON.stringify(sortKeys(await fn(c)))]
  const empty = a === undefined || a === "[]" || a === "{}" || a === "null" || a === '""'
  return { same: a === b && !empty, detail: `files ${String(a).slice(0, 160)} · rows ${String(b).slice(0, 160)}` }
}
/** What the one-record-per-file functions say on a row collection: which exports read and write a row. */
const ROW_EXPORTS = /many to a file: read a row with readRow and write one with writeRow/
/** What `dt get collections/<c>` prints, the one line that says the storage format taken out. */
const described = (w: Fixture, c: string, ...flags: string[]): string => {
  const r = w.dt("get", `collections/${c}`, ...flags)
  assert.equal(r.code, 0, r.stderr)
  const found = r.stdout.match(/^\s*"?format"?: "?(csv|yaml)"?,?$/gm) ?? []
  assert.deepEqual(found.length, 1, `${c} ${flags.join(" ")}: one storage format in ${r.stdout}`)
  return r.stdout.replace(found[0], "")
}
const KEPT_AS_ROWS = [E, P, "ledger/stamps", "ledger/scraps", V]
const SPECIAL: Record<string, () => Promise<Special>> = {
  // the short view, whole, of every twin collection, one with a bound command
  "get-collection": sameOn(w => {
    bindCommand(w)
    const out = KEPT_AS_ROWS.map(c => described(w, c))
    const v = load<Record<string, any>>(out[0])
    assert.deepEqual(Object.keys(v).slice(-5), ["storage", "add", "fields", "read_only", "commands"])
    assert.equal(v.commands[0].command, "/clear")
    assert.equal(v.fields.owner.type, "people")
    return out
  }),
  // and its `add` line, run as printed with a value in each blank, adds the record
  "get-collection-add-line": sameOn(w => {
    const line = load<{ add: string }>(w.dt("get", `collections/${E}`).stdout).add
    const value = { name: "From the line", date: "2026-08-02", amount: "3.00", papers: `${P}/2026-03/p-mar` }
    const argv = line.match(/"[^"]*"|\S+/g).map(a => a.replace(/^"?<(\w+)>"?$/, (_, k) => value[k] ?? assert.fail(a)))
    assert.equal(argv.shift(), "dt")
    const r = w.dt(...argv)
    assert.equal(r.code, 0, r.stderr)
    return { line, added: new Store({ root: w.root }).read(E, "2026-08/from-the-line").fields }
  }),
  "get-collection-full": sameOn(w => {
    const out = KEPT_AS_ROWS.map(c => described(w, c, "--full"))
    const d = load<Record<string, any>>(out[0])
    assert.equal("fields" in d, false, "the file holds its fields once")
    assert.deepEqual(d.compiled.injected, ["id", "created", "last_modified"])
    return out
  }),
  "get-collection-json": sameOn(w => {
    const out = KEPT_AS_ROWS.map(c => described(w, c, "--json"))
    const listed = JSON.parse(w.dt("list", "collections", "--json").stdout).find(r => r.name === E)
    assert.deepEqual(Object.keys(JSON.parse(out[0]).fields), Object.keys(collections("yaml")[E].fields))
    return [...out, listed.fields]
  }),
  // one module's source, which is a question only where two contribute
  "get-collection-module": sameOn(w => {
    const file = path.join(w.root, "modules", "default", "collections", `${V}.collection.yaml`)
    fs.writeFileSync(file, dump({ name: V, overlay: true, fields: { guide: { type: "string" } } }))
    patchModulePkg(w.root, "default", { dependencies: ["keeper"] })
    assert.equal(compileQuietly({ root: w.root, pkg: w.ws.pkg }).code, 0)
    const own = described(w, V, "--module", "keeper")
    assert.doesNotMatch(own, /guide/)
    assert.match(described(w, V), /guide/)
    return own
  }),
  "api:authoredFieldsOf": sameOn(w =>
    KEPT_AS_ROWS.map(c => {
      const d = new Store({ root: w.root }).descriptor(c)
      const authored = c === V ? visits("yaml").fields : collections("yaml")[c].fields
      assert.deepEqual(api.authoredFieldsOf(d), authored, `${c}: what the author wrote`)
      return Object.entries(api.authoredFieldsOf(d))
    })
  ),
  // what a session loads: the listing, the no-records line and the pointer to `dt get collections/<name>`
  "agent-files": sameOn(w => {
    assert.equal(w.dt("compile").code, 0)
    const files = ["CLAUDE.md", "AGENTS.md", "GEMINI.md"].map(f => fs.readFileSync(path.join(w.root, f), "utf8"))
    for (const t of files) assert.match(t, /`dt get collections\/<name>`[^]*ledger\/entries/)
    return files
  }),
  "compile:folder": compiles(
    (c, r) => r && (c[E].storage = { ...c[E].storage, shape: "folder", entry: "index.csv" }),
    /a row has no folder/
  ),
  "compile:under": compiles(
    (c, r) => r && (c[E].storage = { ...c[E].storage, under: { parent: "owner", subfolder: "entries" } }),
    /not placed inside a parent/
  ),
  "compile:parent-of-placed": compiles((c, r) => {
    if (r)
      c.docs = {
        ...c.docs,
        storage: { format: "md", under: { parent: "entry", subfolder: "docs" } },
        fields: { ...c.docs.fields, entry: { type: E } },
      }
  }, /a row has no folder to hold another collection/),
  "compile:body": compiles(
    (c, r) => r && (c[E].fields.note = { type: "markdown", body: true }),
    /prose stays one file per record/
  ),
  "compile:accept": compiles((c, r) => r && (c[E].storage = { ...c[E].storage, accept: ["png"] }), /accept/),
  "compile:max-bytes": compiles((c, r) => r && (c[E].storage = { ...c[E].storage, max_bytes: 10 }), /max_bytes/),
  "api:parseRecord": throwsNaming(s => {
    const d = s.descriptor(E)
    api.parseRecord(isRows(d) ? fileOfRow(s.dir(d), d, "2026-03/t1") : s.read(E, "2026-03/t1").file, d)
  }, ROW_EXPORTS),
  "api:parseRecordText": throwsNaming(s => api.parseRecordText("name: x\n", s.descriptor(E)), ROW_EXPORTS),
  "api:serialize": throwsNaming(s => api.serialize(s.descriptor(E), s.read(E, "2026-03/t1").fields), ROW_EXPORTS),
  "api:idFromRecordPath": throwsNaming(
    s => api.idFromRecordPath(s.descriptor(E), isRows(s.descriptor(E)) ? "2026-03.entry.csv" : "2026-03/t1.entry.yaml"),
    ROW_EXPORTS
  ),
  "api:commitPending": sameOn(w => {
    for (const a of [ADD9, SET2]) assert.equal(w.dt(...a).code, 0)
    const r = api.commitPending(new Store({ root: w.root }), { dryRun: true })
    return r.flatMap(repo => repo.rows.map(x => `${x.verb} ${x.collection}/${x.id}`)).sort()
  }),
  // a row read and written through the exported functions equals the store's own answer for the twin
  "api:readRow-writeRow": sameOn(w => {
    const s = new Store({ root: w.root })
    const d = s.descriptor(E)
    if (!isRows(d)) {
      s.set(E, "2026-03/t2", { qty: 77 })
      return s.read(E, "2026-03/t2").fields
    }
    const file = fileOfRow(s.dir(d), d, "2026-03/t2")
    const was = api.readRow(d, file, "2026-03/t2")
    api.writeRow(d, file, "2026-03/t2", { ...was, qty: 77 }, was)
    return api.readRow(d, file, "2026-03/t2")
  }),
  // a map whose values are typed: a value of the wrong type refused, one of the right type kept
  "api:map-values": sameOn(w => {
    const s = new Store({ root: w.root })
    let refused = ""
    try {
      s.set(E, "2026-03/t1", { counts: { apples: "many" } })
    } catch (e) {
      refused = /counts/.test(e.message) ? "refused, naming counts" : e.message
    }
    assert.ok(refused, "a map value of the wrong type was written")
    s.set(E, "2026-03/t1", { counts: { apples: 3 } })
    return { refused, kept: new Store({ root: w.root }).read(E, "2026-03/t1").fields.counts }
  }),
  "api:renderDisplay": sameOn(w => {
    const f = new Store({ root: w.root }).read(E, "2026-03/t4").fields
    return api.renderDisplay("{{ name }} · {{ amount }} · {{ owner }} · {{ tags }}", { id: "2026-03/t4", ...f })
  }),
  "api:contributedNotes": sameOn(async w =>
    api.contributedNotes(await api.openWorkspace(w.root), E, ["2026-03/t3", "2026-04/t7"])
  ),
  "api:contributedViolations": sameOn(async w => {
    assert.equal(w.dt("set", `${E}/2026-03/t1`, "name=flagged row").code, 0)
    return api.contributedViolations(await api.openWorkspace(w.root))
  }),
}

// ---------------------------------------------------------------- the suite
const byId = new Map(C.map(k => [k.id, k]))
async function outcome(id: string): Promise<Result | { special: Special }> {
  if (results.has(id)) return results.get(id)
  const r = SPECIAL[id] ? { special: await SPECIAL[id]() } : runCase(byId.get(id) ?? assert.fail(`no case ${id}`))
  results.set(id, r)
  return r
}

test("inventory: every verb, type, operator, key and export of the engine is classified, and nothing classified is gone", () => {
  for (const [kind, names] of Object.entries(INVENTORY)) {
    const cls = CLASS[kind]
    assert.deepEqual(
      names.filter(n => !cls[n]),
      [],
      `unclassified ${kind}`
    )
    assert.deepEqual(
      Object.keys(cls).filter(n => !names.includes(n)),
      [],
      `classified ${kind} the engine no longer has`
    )
    for (const [n, c] of Object.entries(cls)) {
      if (c.status === "na") assert.ok(c.why, `${kind} ${n} needs its reason`)
      else assert.ok(c.cases.length, `${kind} ${n} is ${c.status} with no case`)
    }
  }
  const used = new Set(
    Object.values(CLASS).flatMap(cls => Object.values(cls).flatMap(c => ("cases" in c ? c.cases : [])))
  )
  assert.deepEqual(
    C.map(k => k.id).filter(id => !used.has(id)),
    [],
    "every case proves an item"
  )
})

const matrix: Record<string, unknown>[] = []
for (const [kind, cls] of Object.entries(CLASS))
  for (const [name, c] of Object.entries(cls)) {
    if (c.status === "na") {
      matrix.push({ kind, name, status: c.status, why: c.why })
      continue
    }
    test(`${kind} ${name}: ${c.status}`, async () => {
      for (const id of c.cases) {
        const r = await outcome(id)
        if ("special" in r) {
          const s = r.special
          if (c.status === "refused")
            assert.ok(s.refused && s.control !== false, `${id} is not refused as a format boundary: ${s.detail}`)
          else assert.ok(s.same, `${id}: ${s.detail}`)
          continue
        }
        assert.equal(r.vacuous, undefined, `${id} proves nothing: ${r.vacuous}`)
        const [ny, nc] = [norm(r.outY), norm(r.outC)].map(x => x.split("\n"))
        const at = ny.findIndex((l, i) => l !== nc[i])
        const first = at < 0 ? "" : ` · first difference, line ${at}: files "${ny[at]}" · rows "${nc[at]}"`
        const what = `${id}${first}: files say "${r.yaml}" · rows say "${r.csv}" · exit ${r.exit.join("/")} · data ${r.sameData ? "same" : "DIFFERS"} · commits ${r.commits.join("/")} · ${r.rowFiles}`
        if (c.status === "same") assert.ok(r.equal, what)
        else assert.ok(r.exit[1] !== 0 && r.sameData, `${id}: rows did not refuse — ${what}`)
      }
      matrix.push({ kind, name, status: c.status, cases: c.cases })
    })
  }

test("format boundary: a row id names its file, so an id with no container is refused, saying so", () => {
  const { y, c } = twins()
  const [ry, rc] = [y.dt(...ADD_FLAT), c.dt(...ADD_FLAT)]
  assert.deepEqual([ry.code, rc.code], [0, 1])
  assert.match(rc.stdout + rc.stderr, /a row's id is <file>\/<row>/)
})

test("format boundary: a row file is published whole, so naming one of its two pending rows is refused", () => {
  const { y, c } = twins()
  for (const w of [y, c]) for (const a of [ADD9, SET2]) assert.equal(w.dt(...a).code, 0)
  const h = [head(y.root), head(c.root)]
  const [ry, rc] = [y.dt("commit", `${E}/2026-03/t2`, "-m", "t2"), c.dt("commit", `${E}/2026-03/t2`, "-m", "t2")]
  assert.equal(ry.code, 0, "files: each record is its own file")
  assert.deepEqual([head(y.root) - h[0], head(c.root) - h[1]], [1, 0])
  assert.notEqual(rc.code, 0)
  assert.match(rc.stdout + rc.stderr, /2026-03\/t9/, "the refusal names the other pending row")
  assert.match(rc.stdout + rc.stderr, /worktree/, "and the second way on")
})

test("summary", () => {
  const byKind: Record<string, number> = {}
  const total: Record<string, number> = {}
  for (const m of matrix) {
    byKind[`${m.kind} ${m.status}`] = (byKind[`${m.kind} ${m.status}`] ?? 0) + 1
    total[m.status as string] = (total[m.status as string] ?? 0) + 1
  }
  const items = Object.values(INVENTORY).reduce((n, xs) => n + xs.length, 0)
  assert.equal(matrix.length, items, "every item has a result (a failed item has none)")
  assert.deepEqual(
    Object.keys(total).filter(s => !["same", "refused", "na"].includes(s)),
    [],
    "no gap, partial or unverified"
  )
  console.log(JSON.stringify({ items: matrix.length, cases: results.size, total, by_kind: byKind }, null, 1))
})

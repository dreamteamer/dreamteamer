import { META_FLAGS, GLOBAL_FLAGS, VERB_FLAGS } from "../../lib/consts.ts"
import { defaults, fieldsOf, idsOf, isBinary, isRuntime, jsonSchemaOf, recordTitleOf } from "../../record/descriptor.ts"
import { slash } from "../../record/namespace.ts"
import { storageOf } from "../../record/storageOf.ts"
import { commandsFor } from "../../records/commandsFor.ts"
import { isRows } from "../../store/lib/rowFile.ts"
import type { Store } from "../../store/Store.ts"
import type { Descriptor, Field } from "../../types.ts"

export const SHORT_VIEW_NOTE =
  "# What a write needs. --full: the compiled file · --json: everything\n# `editable: false`: a command writes the field · `editable: create`: set when the record is added, not after\n# `constraints`, where there are any, can ask for more than `add` names"

/** A field nobody sets by hand: a mirror, one the engine stores, one computed on read. */
const isReadOnly = (f: Field): boolean => Boolean(f.mirror_of || f.derived || f.virtual)

/**
 * One field definition as a writer needs it: without how surfaces draw it, and without a title or an
 * `on_delete` the author never wrote. Three `display` keys say something about the VALUE and stay.
 */
function definition(f: Field, supplied: Partial<Field> = {}): Field {
  const { display: drawn, ...rest } = f
  const display = drawn ?? {} // `display:` with nothing after it reads as null
  const out: Field = rest as Field
  if (supplied.title !== undefined) delete out.title
  if (supplied.on_delete !== undefined) delete out.on_delete
  for (const key of ["editable", "unit", "unit_field"] as const) if (display[key] !== undefined) out[key] = display[key]
  if (f.fields) out.fields = Object.fromEntries(Object.entries(f.fields).map(([k, v]) => [k, definition(v)] as const))
  if (f.values && typeof f.values === "object") out.values = definition(f.values)
  return out
}

/**
 * The fields a CONSTRAINT makes required on a new record, which `required` does not say: a status whose
 * absence asks for three more. The validator is asked with what the line already gives — its answer about
 * the values is ignored, its answer about absent fields is the one `dt add` would refuse with.
 */
function askedByConstraints(store: Store, d: Descriptor, given: string[]): string[] {
  const check = store.ajv.compile(jsonSchemaOf(d))
  if (!d.constraints || check(Object.fromEntries(given.map(name => [name, ""])))) return []
  return (
    check.errors
      // a branch of a choice is not an answer: the writer picks which of the fields to give
      .filter(e => e.keyword === "required" && e.instancePath === "" && !/\/(anyOf|oneOf)\//.test(e.schemaPath))
      .map(e => String(e.params.missingProperty))
  )
}

/** Where a record written by hand goes: a row in its file, a file inside its parent's folder when it is stored under one. */
function byHandPath(store: Store, d: Descriptor): string {
  const s = storageOf(d)
  if (isRows(d)) return `a row of ${s.path}/<file>.${s.suffix}.csv`
  const file = s.shape === "folder" ? `<id>/${s.entry}` : `<id>.${s.suffix}.${s.format}`
  if (!s.under) return `${s.path}/${file}`
  return `${storageOf(store.descriptor(s.under.collection)).path}/<${s.under.parent}>/${s.under.subfolder}/${file}`
}

/** The command that adds a record, or how it is written where no command line can carry it. */
function addLine(store: Store, d: Descriptor, writable: [string, Field][]): string {
  if (isBinary(d)) return `dt add ${d.name} <id> --from <path>`
  const title = /\{\{\s*([A-Za-z_]\w*)/.exec(recordTitleOf(d))?.[1]
  const titled = writable.some(([name]) => name === title)
  const plain = writable.filter(([, f]) => f.required && f.default === undefined).map(([name]) => name)
  const asked = new Set([...plain, ...askedByConstraints(store, d, titled ? [title, ...plain] : plain)])
  const required = writable.filter(([name]) => asked.has(name) && name !== title)
  // a flag of the verb is read as the flag, never as the field, and no flag carries a nested value
  const taken = new Set([...VERB_FLAGS.add, ...META_FLAGS, ...GLOBAL_FLAGS])
  const unsayable = required.find(([name, f]) => taken.has(name) || f.type === "object" || f.type === "map")
  if (unsayable) return `write ${byHandPath(store, d)} by hand, then dt check — no flag carries \`${unsayable[0]}\``
  // the engine makes the id when one template can be filled from what the line gives (a row's names its file too)
  const given = new Set(["created", "now", "seq", ...(titled ? [title] : []), ...required.map(([name]) => name)])
  for (const [name, f] of writable) if (f.default !== undefined) given.add(name)
  const makesId = [idsOf(d).from ?? "{{ name | slug }}"]
    .flat()
    .some(t => (!isRows(d) || t.includes("/")) && [...t.matchAll(/\{\{\s*([A-Za-z_]\w*)/g)].every(m => given.has(m[1])))
  return [
    `dt add ${d.name}`,
    ...(titled ? [`"<${title}>"`] : []),
    ...required.map(([name]) => `--${name} <${name}>`),
    ...(makesId ? [] : [isRows(d) ? "--id <file>/<row>" : "--id <id>"]),
  ].join(" ")
}

/** The commands bound to a collection, with the conditions `dt next` judges a record by. */
function boundCommands(store: Store, name: string): Record<string, unknown>[] {
  return commandsFor(store, name).commands.map(c => {
    const b = store.read("command-bindings", c.binding.slice("command-bindings/".length)).fields
    return {
      command: slash(c.name),
      does: c.description,
      scope: c.scope,
      ...(b.available_when ? { available_when: b.available_when } : {}),
      ...(b.done_when ? { done_when: b.done_when } : {}),
    }
  })
}

/**
 * A collection as a session needs it before its first write of the kind, in the descriptor's own
 * vocabulary. It REMOVES a fixed list (what compile recorded, how surfaces draw it) rather than
 * choosing what to show, so a key added to the format later is printed, never silently missing.
 */
export function shortView(store: Store, name: string): Record<string, unknown> {
  const d = store.descriptor(name)
  const { compiled: _compiled, display: _display, fields: _fields, storage, constraints, ...authored } = d
  const { path, format, shape, suffix } = storageOf(d) // the folder `dt add` writes to, where compile resolved another
  const all = Object.entries(fieldsOf(d))
  const writable = all.filter(([, f]) => !isReadOnly(f))
  const commands = boundCommands(store, name)
  return {
    ...authored,
    storage: { ...storage, path, format, shape, suffix },
    // a system kind is a source in a module, written in a way of its own
    ...(isRuntime(d) ? {} : { add: addLine(store, d, writable) }),
    fields: Object.fromEntries(writable.map(([k, f]) => [k, definition(f, defaults(d).fields?.[k])])),
    ...(constraints ? { constraints } : {}),
    read_only: Object.fromEntries(
      all
        .filter(([, f]) => isReadOnly(f))
        .map(([k, f]) => [
          k,
          f.mirror_of ? `set \`${f.mirror_of}\` on ${f.type}` : (f.description ?? "read, never set"),
        ])
    ),
    ...(commands.length ? { commands } : {}),
  }
}

// `dt relocate` for a change of storage FORMAT, both ways — a collection whose descriptor says rows
// while its records are still files, or files while they are still rows — and for a row file not in
// canonical form. Ids are kept exactly: a record `2026-03/bread` is the file `2026-03/bread.<suffix>.yaml`
// or the row `bread` of `2026-03.<suffix>.csv`, so no reference anywhere changes.
//
// What it proves is a RECONCILIATION MANIFEST, computed before from the records as they are and after
// from what was written, by one function reading through the store in either format; the two must be
// equal or every write is undone. What cannot be carried stops the plan, as kinds and counts: this
// output is for a run whose data nobody may see, so it never names a value or an id.
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { walk } from "../lib/walk.ts"
import { atomicWrite } from "../lib/atomicWrite.ts"
import { escapeRe } from "../lib/escapeRe.ts"
import { serialize } from "../record/serialize.ts"
import { columnsOf, encodeRows, sameJson, sortKeys } from "../record/rowsCsv.ts"
import { storageOf } from "../record/storageOf.ts"
import { fieldsOf, storedFieldsOf, targetsOf } from "../record/descriptor.ts"
import type { Descriptor, Fields, Storage } from "../types.ts"
import type { Store } from "./Store.ts"
import type { RelocatePlan, Undo } from "./types.ts"
import {
  containerOf,
  decodeFile,
  fileOfRow,
  localOf,
  readsAsRows,
  rewrite,
  rewriteRows,
  rowFilesIn,
} from "./lib/rowFile.ts"
import { refusePendingRows } from "./lib/pendingRows.ts"
import { snapshot } from "./lib/snapshot.ts"
import { refuseUnpublished } from "./relocate.ts"

type Format = Storage["format"]
export type Rec = { id: string; fields: Fields; file: string; format: Format }
export type Manifest = ReturnType<typeof manifestOf>
export type FormatPlan = RelocatePlan<"format" | "canonical"> & { applied: boolean; manifest: Manifest; nulls: number }

/** The pseudo-field a markdown file's prose is read into, so that text no column can hold is counted, not dropped. */
const BODY = "(body text)"

/**
 * The store as it reads `collection` kept in `format`: the same store with that one descriptor's format
 * changed and its caches its own. A markdown view reads the prose after the frontmatter into `BODY`.
 */
function viewOf(store: Store, d: Descriptor, format: Format): Store {
  const fields = format === "md" ? { ...fieldsOf(d), [BODY]: { type: "markdown", body: true } } : fieldsOf(d)
  const v = { ...d, storage: { ...d.storage, format }, compiled: { ...d.compiled, fields } }
  return Object.assign(Object.create(store) as Store, {
    descriptors: new Map(store.descriptors).set(d.name, v),
    _idsCache: new Map(),
    _addedDates: new Map(),
    _duplicates: new Map(),
  })
}

/**
 * Every record of `collection` as the store reads it in each of `formats`, a later format's record
 * winning an id both hold (after a killed run, a record may be in both). `created` is filled the way
 * the store answers it — the stamp, else the id's date, else git — so a file's history is in the record.
 */
export function readAs(store: Store, collection: string, formats: Format[]): Map<string, Rec> {
  const out = new Map<string, Rec>()
  for (const format of formats) {
    const v = viewOf(store, store.descriptor(collection), format)
    for (const r of v.readAll(collection)) {
      const created = v.createdOf(collection, r.id, r.fields, r.file)
      out.set(r.id, { ...r, format, fields: created ? { ...r.fields, created } : r.fields })
    }
  }
  return out
}

/** A record without its explicit nulls: a row cannot hold one, so it reads back as absent. */
const clean = (f: Fields): Fields => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null))
/** Six decimal places, exactly: a decimal-string amount never passes through a float. */
function scaled(s: string): bigint {
  const [i, f = ""] = s.replace("-", "").split(".")
  return (s.startsWith("-") ? -1n : 1n) * BigInt(i + f.padEnd(6, "0").slice(0, 6))
}

/**
 * The reconciliation manifest: the count, the count per container, the sum of every numeric and
 * decimal-string field per container, the references per field, how many records have `created`, and
 * one hash per record over its id and its values in a fixed key order (which covers `created`).
 */
export function manifestOf(d: Descriptor, records: Iterable<{ id: string; fields: Fields }>) {
  const m = { count: 0, containers: {} as Record<string, number>, sums: {} as Record<string, string> }
  const more = { refs: {} as Record<string, number>, created: 0, hashes: [] as string[] }
  const fields = Object.entries(storedFieldsOf(d))
  for (const { id, fields: all } of records) {
    const f = clean(all)
    const c = id.slice(0, Math.max(0, id.lastIndexOf("/")))
    m.count++
    m.containers[c] = (m.containers[c] ?? 0) + 1
    more.created += f.created ? 1 : 0
    for (const [name, def] of fields.filter(([k]) => f[k] !== undefined)) {
      const v = f[name]
      // from 1e21 up `toFixed` answers with an exponent; such a number is whole
      const n =
        typeof v === "number"
          ? Math.abs(v) < 1e21
            ? v.toFixed(6)
            : `${BigInt(v)}`
          : /^-?\d+\.\d+$/.test(String(v))
            ? String(v)
            : null
      if (targetsOf(def)) more.refs[name] = (more.refs[name] ?? 0) + [v].flat().length
      else if (n !== null) m.sums[`${c}|${name}`] = String(BigInt(m.sums[`${c}|${name}`] ?? 0) + scaled(n))
    }
    more.hashes.push(
      createHash("sha256")
        .update(`${id}\n${JSON.stringify(sortKeys(f))}`)
        .digest("hex")
    )
  }
  return { ...m, ...more, hashes: more.hashes.sort() }
}

/** `xs` in groups by `key`, first-seen order. */
function groupBy<T>(xs: Iterable<T>, key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x])
  return m
}

/** The kind of a row that will not encode, named without its value. */
const kindOf = (msg: string): string =>
  /names no file/.test(msg)
    ? "id names no file (dt rename each into a container BEFORE storage.format says csv: set the format back, rename, set it again)"
    : /field (\S+) is/.test(msg)
      ? `wrong type in field ${/field (\S+) is/.exec(msg)[1]}`
      : "local id cannot start a row"

/**
 * The format-drift or canonical plan for `collection`, applied unless `dryRun`; null when its records
 * are all in the descriptor's format and every row file is canonical (the layout relocate then runs).
 */
export function relocateFormat(store: Store, collection: string, dryRun: boolean): FormatPlan | null {
  const d = store.writableDescriptor(collection)
  const { suffix, format, repo } = storageOf(d)
  const dir = store.dir(d)
  if (format === "binary") return null
  const tail = new RegExp(`\\.${escapeRe(suffix)}\\.(md|yaml|json|csv)$`)
  const toRows = format === "csv"
  const walked = fs.existsSync(dir)
    ? [...walk(dir)].filter(f => toRows || !f.endsWith(".csv") || readsAsRows(d, f))
    : []
  const found = new Set(walked.map(f => tail.exec(f)?.[1] as Format))
  const from = toRows ? [...found].find(f => f && f !== "csv") : found.has("csv") ? "csv" : undefined
  const columns = columnsOf(d)
  const bent = toRows && !from ? rowFilesIn(dir, d).filter(f => !isCanonicalFile(d, f)) : []
  if (!from && !bent.length) return null
  const all = readAs(store, collection, from ? [format, from] : [format])
  const moving = [...all.values()].filter(r => (from ? r.format === from : bent.includes(r.file)))
  const before = manifestOf(d, all.values())
  const problems: Record<string, number> = {}
  const bump = (k: string): number => (problems[k] = (problems[k] ?? 0) + 1)
  const known = new Set(columns.map(c => c.name))
  for (const r of toRows ? moving : []) {
    Object.keys(clean(r.fields))
      .filter(k => !known.has(k))
      .forEach(k => bump(k === BODY ? "body text" : "unknown field"))
    try {
      containerOf(d, r.id)
      const f = Object.fromEntries(Object.entries(clean(r.fields)).filter(([k]) => known.has(k)))
      encodeRows(columns, [{ id: localOf(r.id), fields: f }])
    } catch (e) {
      bump(kindOf((e as Error).message))
    }
  }
  // two ids (to files) or two containers (to rows) that differ only in letter case would be one file
  // where case is ignored
  const names = toRows ? new Set([...all.keys()].map(id => id.slice(0, Math.max(0, id.lastIndexOf("/"))))) : all.keys()
  const clash = [...groupBy(names, n => n.toLowerCase()).values()].filter(g => g.length > 1).flat().length
  if (clash) problems[`${toRows ? "file names" : "ids"} that differ only in letter case`] = clash
  const to = (r: Rec): string => (toRows ? fileOfRow(dir, d, r.id) : store.filePath(d, r.id, undefined, r.fields))
  const plan: FormatPlan = {
    collection,
    problems: Object.entries(problems).map(([k, n]) => `${collection}: cannot be carried — ${k}: ${n}`),
    // a plan that stops moves nothing, and an id that names no file has nowhere to go
    moves: Object.keys(problems).length
      ? []
      : moving.map(r => ({ id: r.id, from: r.file, to: from ? to(r) : r.file, why: from ? "format" : "canonical" })),
    applied: false,
    manifest: before,
    nulls: moving.reduce((n, r) => n + Object.values(r.fields).filter(v => v === null).length, 0),
  }
  if (plan.problems.length && !dryRun)
    throw new Error(`relocate refused:\n  ${plan.problems.join("\n  ")}\nnothing was moved.`)
  if (dryRun) return plan
  // a file moved on top of an unpublished edit hides the edit; a row file it writes is published whole
  const byFile = groupBy(moving, r => (toRows ? to(r) : r.file))
  refuseUnpublished(store, d, from ? [...new Set(moving.map(r => r.file))] : [], collection)
  const own = new Map([...byFile].map(([f, rs]) => [path.resolve(f), new Set(rs.map(r => localOf(r.id)))]))
  refusePendingRows(store, toRows ? [...byFile.keys()] : [], "Nothing was written.", from ? own : undefined)
  return store.withWriteLock(() => {
    const undos: Undo[] = []
    const rollback = (): void => undos.reverse().forEach(u => u())
    const view = from ? viewOf(store, d, from) : store
    const gone = (files: string[]): void => files.forEach(f => [fs.rmSync(f), store._pruneAround(d, f)])
    try {
      // one file, or one file's records, at a time: a kill between two leaves each record in one form
      for (const [file, rs] of byFile) {
        const rows = new Map(rs.map(r => [localOf(r.id), clean(r.fields)]))
        const put = [...rows].map(([id, fields]) => ({ id, fields }))
        if (toRows) undos.push(rewrite(d, file, old => [...old.filter(o => !rows.has(o.id)), ...put]))
        for (const r of toRows ? [] : rs) {
          undos.push(snapshot([to(r)]))
          fs.mkdirSync(path.dirname(to(r)), { recursive: true })
          atomicWrite(to(r), serialize(d, clean(r.fields)))
        }
        if (!from) continue
        const sources = toRows ? rs.map(r => r.file) : [file]
        undos.push(toRows ? snapshot(sources) : rewriteRows(view.descriptor(collection), file, () => null))
        gone(sources)
      }
      store._idsCache.delete(collection)
      const after = manifestOf(d, readAs(store, collection, [format]).values())
      // compared as values: `before` read the new format's records first, so its keys are in another order
      if (!sameJson(after, before))
        throw new Error(`relocate undone: the records read back differ from the records before — nothing was changed`)
    } catch (e) {
      rollback()
      store._idsCache.delete(collection)
      throw e
    }
    const files = [...new Set([...byFile].flatMap(([f, rs]) => [f, ...rs.map(r => (toRows ? r.file : to(r)))]))]
    store.commit(files, `dreamteamer: ${collection} relocate ${moving.length} record(s) to ${format}`, rollback, repo)
    return { ...plan, applied: true }
  })
}

function isCanonicalFile(d: Descriptor, file: string): boolean {
  const { text, rows } = decodeFile(d, file)
  return encodeRows(columnsOf(d), rows) === text
}

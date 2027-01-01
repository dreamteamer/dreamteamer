import type { Fields } from "../types.ts"
import { storageOf } from "../record/storageOf.ts"
import { placementOf, isNested, localOfNestedId } from "../record/placement.ts"
import fs from "node:fs"
import path from "node:path"
import { atomicWrite } from "../lib/atomicWrite.ts"
import { serialize } from "../record/serialize.ts"
import type { Store } from "./Store.ts"
import type { Undo } from "./types.ts"
import { fileOfRow, hasRow, isRows, readRow, writeRow, writeRows } from "./lib/rowFile.ts"

export function set(store: Store, collection: string, id: string, changes: Fields): { id: string; file: string } {
  const d = store.writableDescriptor(collection)
  // first: on a file record every field is read from the file, so the answer is the replacement
  if (storageOf(d).format === "binary") {
    throw new Error(
      `${collection}/${id} is a file record — its fields are derived from the file, so there is nothing to set. Replace it with \`dreamteamer add ${collection} ${id} --from <path> --force\`.`
    )
  }
  store.refuseMirrorWrites(collection, id, Object.keys(changes))
  store.refuseEngineWrites(d, Object.keys(changes))
  store.assertUnambiguous(collection, id)
  const { fields, file } = store.read(collection, id)
  const nestedUnder = placementOf(d)
  if (
    isNested(nestedUnder) &&
    Object.hasOwn(changes, nestedUnder.parent) &&
    changes[nestedUnder.parent] !== fields[nestedUnder.parent]
  ) {
    throw new Error(
      `${collection}/${id}: ids of ${collection} begin with their ${nestedUnder.parent}'s id, so changing ${nestedUnder.parent} changes the id — rename it instead: dreamteamer rename ${collection}/${id} <new parent id>/${localOfNestedId(id)}. nothing was written.`
    )
  }
  const rows = isRows(d)
  const previous = rows ? "" : fs.readFileSync(file, "utf8")
  const next = { ...fields, ...changes }
  for (const [k, v] of Object.entries(changes)) if (v === null || v === "") delete next[k]
  store.validate(d, next)
  store.refuseDuplicateValues(d, collection, id, next, Object.keys(changes))
  // A placed record FOLLOWS ITS OWNER FIELD: changing it moves the file to the new parent's folder
  // (or back to the fallback root) in this same write, id unchanged. Only a change to THAT field
  // moves anything — a record found in the wrong folder stays there when some other field is
  // edited, and `check` keeps reporting the mismatch until `relocate` is asked. Moving it as a
  // side effect of an unrelated edit would make a rename of a meeting relocate a file nobody
  // mentioned, in a commit whose subject says otherwise.
  store._assertContained(d, file) // the existing file, not only a new destination (R2b)
  const target = store.ownerChanged(d, fields, next) ? store.filePath(d, id, undefined, next) : file
  if (target !== file) store._assertContained(d, target)
  if (target !== file && fs.existsSync(target))
    throw new Error(`${collection}/${id}: ${path.relative(store.root, target)} already exists — nothing was written.`)
  return store.withWriteLock(() => {
    store._idsCache.delete(collection)
    // ONE rollback boundary for the bytes, the move and the mirrors (R1): the field write used to
    // sit before the move and outside any try, so a rename refused by the filesystem left a file
    // in the OLD folder saying it belonged to the NEW owner — a record `check` reports and a
    // verb that threw. Whatever fails, `undo` puts the original bytes back where they were.
    let unmove: Undo | null = null // the move's undo — or, for a row, its write's
    const undo = () => {
      unmove?.()
      if (!rows) atomicWrite(file, previous)
    }
    try {
      // a row is replaced in its file, which never moves: the id names it. `fields` is the row this
      // change was based on, so a row another process changed since is refused, not overwritten
      if (rows) unmove = writeRow(d, file, id, next, fields)
      else atomicWrite(file, serialize(d, next, previous))
      if (target !== file) unmove = store._moveRecord(d, file, target)
    } catch (e) {
      undo()
      throw e
    }
    // `fields` is the record as it was ON DISK and `next` as it will be, which is exactly the
    // before/after pair a mirror edit is: an FK that moved detaches from the old target and
    // attaches to the new one, in this same write. Same ordering as `add` — see the note there.
    let mirrors
    try {
      mirrors = store.applyMirrorEdits(d, id, fields, next, file)
    } catch (e) {
      undo()
      throw e
    }
    // both paths of a move, so a commit stages the deletion and the addition together
    store.commit(
      [target, ...(unmove ? [file] : []), ...mirrors.files],
      `dreamteamer: ${collection} set ${id}`,
      () => {
        mirrors.undo()
        undo()
      },
      store.repoOfFile(d, file)
    )
    return { id, file: target }
  })
}

/**
 * `set` for many records of one collection. A row collection validates every row first, then writes
 * each file ONCE under one lock with one undo: a `set` per row rewrites a file once per row in it, and
 * `reorder --init` over 10,000 rows in 12 files went from about 39 s to 0.5 s (design section 7). A
 * file collection is a `set` per record, as it always was.
 */
export function setMany(store: Store, collection: string, changes: Map<string, Fields>): { written: number } {
  const d = store.writableDescriptor(collection)
  if (!isRows(d)) {
    for (const [id, c] of changes) set(store, collection, id, c)
    return { written: changes.size }
  }
  const byFile = new Map<string, Map<string, Fields>>()
  const before = new Map<string, Fields>()
  for (const [id, c] of changes) {
    store.refuseMirrorWrites(collection, id, Object.keys(c))
    store.refuseEngineWrites(d, Object.keys(c))
    const file = fileOfRow(store.dir(d), d, id)
    if (!hasRow(d, file, id)) throw new Error(`${collection}/${id}: no such record — nothing was written.`)
    before.set(id, readRow(d, file, id))
    const next = { ...before.get(id), ...c }
    for (const [k, v] of Object.entries(c)) if (v === null || v === "") delete next[k]
    store.validate(d, next)
    store.refuseDuplicateValues(d, collection, id, next, Object.keys(c))
    byFile.set(file, (byFile.get(file) ?? new Map<string, Fields>()).set(id, next))
  }
  return store.withWriteLock(() => {
    store._idsCache.delete(collection)
    const undos: Undo[] = []
    const files: string[] = []
    const undo = (): void => {
      for (const u of [...undos].reverse()) u()
      store._idsCache.delete(collection)
    }
    try {
      for (const [file, next] of byFile) {
        // the rows as read: one another process changed since is refused, as `set` refuses it
        for (const id of next.keys())
          if (JSON.stringify(readRow(d, file, id)) !== JSON.stringify(before.get(id)))
            throw new Error(`${collection}/${id} changed on disk since it was read — nothing was written.`)
        undos.push(writeRows(d, file, next))
        files.push(file)
      }
      for (const [file, next] of byFile)
        for (const [id, fields] of next) {
          const m = store.applyMirrorEdits(d, id, before.get(id), fields, file)
          undos.push(m.undo)
          files.push(...m.files)
        }
    } catch (e) {
      undo()
      throw e
    }
    store.commit(files, `dreamteamer: ${collection} set ${changes.size} records`, undo, store.repoOfFile(d, files[0]))
    return { written: changes.size }
  })
}

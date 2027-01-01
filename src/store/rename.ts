import { idsOf } from "../record/descriptor.ts"
import { patternRe } from "../record/records.ts"
import { placementOf, isNested, parentOfNestedId, placedRoot, localOfNestedId } from "../record/placement.ts"
import path from "node:path"
import { storageOf } from "../record/storageOf.ts"
import fs from "node:fs"
import { parseRecordText } from "../record/parseRecordText.ts"
import { bodyField } from "../record/bodyField.ts"
import { atomicWrite } from "../lib/atomicWrite.ts"
import { serialize } from "../record/serialize.ts"
import type { Store } from "./Store.ts"
import { recordFileName } from "./lib/recordFileName.ts"
import { pruneEmptyDirs } from "./lib/pruneEmptyDirs.ts"
import type { Descriptor } from "../types.ts"
import type { RewriteResult, Undo } from "./types.ts"
import { fileOfRow, hasRow, isRows, readRow, refuseCaseClash, rowFilesOf, writeRow } from "./lib/rowFile.ts"

type Renamed = { id: string; rewrites: number; touched?: number; skipped?: number; ambiguous?: number; rows?: number }

export function rename(store: Store, collection: string, oldId: string, newId: string): Renamed {
  const d = store.writableDescriptor(collection)
  store.assertUnambiguous(collection, oldId)
  store.read(collection, oldId) // existence check
  if (oldId === newId) return { id: newId, rewrites: 0 }
  if (idsOf(d).pattern && !patternRe(idsOf(d).pattern).test(newId)) {
    throw new Error(`id "${newId}" does not match pattern ${idsOf(d).pattern} — nothing was renamed.`)
  }
  if (isRows(d)) return renameRow(store, d, collection, oldId, newId)
  const oldUnit = store.recordRoot(d, oldId) // folder-shape: move the WHOLE folder
  store._assertContained(d, oldUnit)
  // a placed record keeps the folder it is in: a rename changes the id, never the owner — except a
  // NESTED one, whose id begins with its parent's: renaming it to another parent moves it there
  const under = placementOf(d)
  const nested = isNested(under)
  const newParent = nested ? parentOfNestedId(newId) : null
  const parentChanged = nested && newParent !== parentOfNestedId(oldId)
  if (nested && !newId.includes("/"))
    throw new Error(
      `${collection}/${newId}: ids of ${collection} begin with their ${under.parent}'s id — nothing was renamed.`
    )
  if (parentChanged && !store.ids(under.collection).has(newParent))
    throw new Error(
      `${collection}/${newId}: there is no ${under.collection}/${newParent} to move it under — nothing was renamed.`
    )
  // ⚠ The destination is DERIVED, never looked up: recordRoot answers for a record that EXISTS —
  // from the index for an opaque one — so asking it for the new id threw "no such record" on every
  // rename of a `format: binary` record. The new unit is the write root's: the folder for a folder shape, the file otherwise — keeping the extension an opaque
  // record carries, which only its current file name knows.
  const newUnit = nested
    ? path.join(
        placedRoot(under, store.dir(d), store.parentDir(d), newParent),
        recordFileName(d, localOfNestedId(newId))
      )
    : placementOf(d)
      ? path.join(store.rootOfFile(d, oldUnit), recordFileName(d, newId))
      : storageOf(d).shape === "folder"
        ? path.join(store.dir(d), newId)
        : storageOf(d).format === "binary"
          ? path.join(store.dir(d), `${newId}.${storageOf(d).suffix}${path.extname(oldUnit)}`)
          : path.join(store.dir(d), recordFileName(d, newId))
  store._assertContained(d, newUnit)
  if (fs.existsSync(newUnit) || (placementOf(d) && store.ids(collection).has(newId)))
    throw new Error(`${collection}/${newId} already exists — nothing was renamed.`)
  return store.withWriteLock(() => {
    store._idsCache.delete(collection)
    // a folder-shape PARENT carries the records placed inside it along — their files move,
    // their ids do not, and their id memos are stale the moment the folder is
    store._dropPlacedUnder(collection)
    fs.mkdirSync(path.dirname(newUnit), { recursive: true })
    const oldBytes = parentChanged ? fs.readFileSync(oldUnit, "utf8") : null
    fs.renameSync(oldUnit, newUnit)
    // the owner field follows the id's new first segment, in the same write
    if (parentChanged) {
      const f = parseRecordText(oldBytes, d, bodyField(d))
      f[under.parent] = `${under.collection}/${newParent}`
      atomicWrite(newUnit, serialize(d, f, oldBytes))
    }
    pruneEmptyDirs(path.dirname(oldUnit), store.rootOfFile(d, oldUnit)) // cross-partition renames leave empty date dirs
    const unmove = (): void => {
      fs.mkdirSync(path.dirname(oldUnit), { recursive: true })
      fs.renameSync(newUnit, oldUnit)
      if (oldBytes !== null) atomicWrite(oldUnit, oldBytes)
      pruneEmptyDirs(path.dirname(newUnit), store.rootOfFile(d, newUnit))
      store._dropPlacedUnder(collection)
    }
    // rewrite inbound references (frontmatter/structured always; prose only via wikilinks). It
    // snapshots what it writes as it writes it — see rewriteRefs for why the caller cannot. It can
    // throw (a row file that will not decode), having undone its own writes: the move is undone too.
    let refs: RewriteResult
    try {
      refs = store.rewriteRefs(`${collection}/${oldId}`, `${collection}/${newId}`)
    } catch (e) {
      unmove()
      throw e
    }
    store.commit(
      [oldUnit, newUnit, ...refs.touched],
      `dreamteamer: ${collection} rename ${oldId} → ${newId}`,
      () => [unmove(), refs.restore()],
      storageOf(d).repo
    )
    return reported(store, newId, refs)
  })
}

/**
 * A row moves in three writes: insert it under the new id, rewrite every reference, remove it under
 * the old id. At every point between, both ids hold the record and every reference names one of them,
 * so a process killed anywhere leaves no reference to nothing (a file record's rename moves the file
 * first and rewrites after). The copy a kill leaves is removed with `dt rm`: a rename onto an id that
 * holds a row is refused even when the two rows are equal, because an equal row cannot be told from a
 * real collision. Within one file it is the same three writes to that file.
 */
function renameRow(store: Store, d: Descriptor, collection: string, oldId: string, newId: string): Renamed {
  const file = fileOfRow(store.dir(d), d, oldId)
  const target = fileOfRow(store.dir(d), d, newId)
  const taken = (): void => {
    if (hasRow(d, target, newId)) throw new Error(`${collection}/${newId} already exists — nothing was renamed.`)
  }
  taken()
  return store.withWriteLock(() => {
    refuseCaseClash(store.dir(d), d, newId)
    taken()
    store._idsCache.delete(collection)
    const undos: Undo[] = []
    const undo = (): void => {
      for (const u of [...undos].reverse()) u()
      store._idsCache.delete(collection)
    }
    let refs: RewriteResult
    try {
      undos.push(writeRow(d, target, newId, readRow(d, file, oldId), null))
      store._idsCache.delete(collection)
      refs = store.rewriteRefs(`${collection}/${oldId}`, `${collection}/${newId}`)
      undos.push(refs.restore)
      undos.push(writeRow(d, file, oldId, null))
    } catch (e) {
      undo()
      throw e
    }
    store.commit(
      [...new Set([target, file, ...refs.touched])],
      `dreamteamer: ${collection} rename ${oldId} → ${newId}`,
      undo,
      storageOf(d).repo
    )
    return reported(store, newId, refs)
  })
}

/** What a rename prints beside its result, and the counts it answers: rows of row files counted as rows. */
function reported(store: Store, newId: string, refs: RewriteResult): Renamed {
  const { touched, rewrites, skipped, ambiguous, rows } = refs
  // each entry names the PAIR it came from, because a batch has more than one — see rewriteRefsBatch
  for (const s of skipped) {
    if (s.row) {
      console.warn(
        `⚠ ${s.row}: ${s.count} occurrence(s) of ${s.oldRef} in a text cell left untouched — in a row only reference and JSON cells are rewritten`
      )
      continue
    }
    console.warn(
      `⚠ ${path.relative(store.root, s.file)}: ${s.count} raw-prose occurrence(s) of ${s.oldRef} left untouched — only [[wikilinks]] are maintained in bodies (decision 7)`
    )
  }
  for (const a of ambiguous) {
    console.warn(
      `⚠ ${path.relative(store.root, a.file)}: ${a.count} bare [[${a.base}]] wikilink(s) left untouched — ${a.claimants.join(", ")} also ends in "${a.base}", so nothing here can tell which record the link means. Rewrite by hand, or spell it [[${a.newRef}]].`
    )
  }
  const rowFile = rowFilesOf(store)
  const files = touched.filter(f => !rowFile(f)).length
  return {
    id: newId,
    rewrites,
    touched: files,
    skipped: skipped.length,
    ambiguous: ambiguous.length,
    ...(rows.length ? { rows: rows.length } : {}),
  }
}

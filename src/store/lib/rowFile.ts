// The row file of a `storage.format: csv` collection, and every read and write of one. A row's id is
// `<container>/<local id>`: the container names the file, as a folder is part of a file record's id,
// so `2026-03/bread` is the row `bread` of `2026-03.<suffix>.csv` and one read needs one file, never
// an index. Nothing is kept beside the files: a decoded file is held in memory only, dropped when its
// stamp changes, and the files held are bounded by their size.
import fs from "node:fs"
import path from "node:path"
import { walk } from "../../lib/walk.ts"
import { assertSafeId } from "../../record/records.ts"
import { columnsOf, decodeRows, encodeRows } from "../../record/rowsCsv.ts"
import type { CsvRow } from "../../record/rowsCsv.ts"
import { storageOf } from "../../record/storageOf.ts"
import type { Descriptor, Fields } from "../../types.ts"
import type { Undo } from "../types.ts"
import type { Store } from "../Store.ts"

export const isRows = (d: Descriptor): boolean => storageOf(d).format === "csv"

/** The local id: the last segment, which never holds a slash. */
export const localOf = (id: string): string => id.slice(id.lastIndexOf("/") + 1)

/**
 * The container an id names: everything before its last slash. Refused when there is none, and when a
 * segment starts with a dot, which the collection walk skips: such a file would hold rows a point read
 * finds and `list` and `check` never see.
 */
export function containerOf(d: Descriptor, id: string): string {
  assertSafeId(id)
  const at = id.lastIndexOf("/")
  if (at < 1)
    throw new Error(
      `${d.name}/${id}: a row's id is <file>/<row> — "${id}" names no file to keep it in (for example 2026-03/${id})`
    )
  const container = id.slice(0, at)
  if (container.split("/").some(s => s.startsWith(".")))
    throw new Error(`${d.name}/${id}: a row's file name may not start with a dot`)
  return container
}

const fileName = (d: Descriptor, container: string): string => `${container}.${storageOf(d).suffix}.csv`

/** The file a row lives in, inside the collection's folder `dir`. The id says so: nothing is read. */
export const fileOfRow = (dir: string, d: Descriptor, id: string): string =>
  path.join(dir, ...fileName(d, containerOf(d, id)).split("/"))

/**
 * Refuse a write whose file, or a folder on the way to it, differs only in letter case from a name in
 * the folder listing. Compared against the listing, not by asking the file system, so the answer is
 * the same on one that ignores case and on one that does not: `Low/a` beside `low.<suffix>.csv` would
 * be two files on one and one file on the other.
 */
export function refuseCaseClash(dir: string, d: Descriptor, id: string): void {
  let at = dir
  for (const seg of fileName(d, containerOf(d, id)).split("/")) {
    const clash = fs.existsSync(at) && fs.readdirSync(at).find(n => n !== seg && n.toLowerCase() === seg.toLowerCase())
    if (clash)
      throw new Error(`${d.name}/${id}: ${clash} differs from ${seg} only in letter case — nothing was written.`)
    at = path.join(at, seg)
  }
}

/** For the workspace-wide passes: which row collection and container a record file is, or null for a file record. */
export function rowFilesOf(store: Store): (file: string) => { d: Descriptor; container: string } | null {
  const dirs = [...store.descriptors.values()].filter(isRows).map(d => [store.dir(d), d] as const)
  return file => {
    for (const [dir, d] of dirs) {
      const rel = path.relative(dir, file).split(path.sep).join("/")
      const tail = `.${storageOf(d).suffix}.csv`
      if (!rel.startsWith("..") && rel.endsWith(tail)) return { d, container: rel.slice(0, -tail.length) }
    }
    return null
  }
}

/**
 * Is `file` on disk, under the very name the id spells? On a file system that ignores letter case
 * `Low/a` would otherwise read the row `a` of `low.<suffix>.csv`: two ids, one record.
 */
export function exactFile(d: Descriptor, file: string, id: string): boolean {
  const rel = path.join(...fileName(d, containerOf(d, id)).split("/"))
  return fs.existsSync(file) && fs.realpathSync.native(file).endsWith(path.sep + rel)
}

// The cache of decoded files, least recently used first. BOUNDED BY BYTES, not by a count of files:
// resolving references jumps between months, and a four-file limit made 1,000 such reads decode a file
// most times (670 decodes and 1.1 s, against 12 and 73 ms: `node test/perf/rows-bench.ts --cache`).
const cache = new Map<string, { stamp: string; size: number; rows: Map<string, Fields> }>()
let limit = 32 * 1024 * 1024
const stats = { opens: 0, bytes: 0, rowsDecoded: 0, cachedBytes: 0 }

/** What this process has read of row files, and what it holds decoded. For tests and the bench. */
export const rowStats = (): typeof stats => ({ ...stats })

/** Bound the decoded files held, in bytes of file text. For tests and the bench. */
export function setRowCacheLimit(bytes: number): void {
  limit = bytes
  for (const f of [...cache.keys()]) drop(f)
}

function drop(file: string): void {
  stats.cachedBytes -= cache.get(file)?.size ?? 0
  cache.delete(file)
}

/** A row file's text, counted in `rowStats`. */
export function readText(file: string): string {
  const text = fs.readFileSync(file, "utf8")
  stats.opens++
  stats.bytes += Buffer.byteLength(text)
  return text
}

/**
 * A file's rows by local id, decoded once per stamp. The inode is in the stamp because every write
 * replaces the file by a rename, so another process's write is seen even within one mtime tick; the
 * columns are in it because the same text reads differently under another descriptor. A file not held
 * whose text lacks `probe` is read and not decoded (no rows): a scan for one record's references reads
 * every file and decodes only the files that name it.
 */
export function readRows(d: Descriptor, file: string, probe = ""): Map<string, Fields> {
  const s = fs.statSync(file)
  const stamp = `${s.ino}:${s.size}:${s.mtimeMs}:${JSON.stringify(columnsOf(d))}`
  let rows = cache.get(file)?.stamp === stamp ? cache.get(file).rows : undefined
  if (!rows) {
    const text = readText(file)
    if (!text.includes(probe)) return new Map()
    rows = new Map(decodeFile(d, file, text).rows.map(r => [r.id, r.fields]))
    stats.rowsDecoded += rows.size
  }
  drop(file)
  cache.set(file, { stamp, size: s.size, rows }) // most recently used last
  stats.cachedBytes += s.size
  for (const f of cache.keys()) {
    if (stats.cachedBytes <= limit || f === file) break
    drop(f)
  }
  return rows
}

/** A file's text and its rows in file order, read once; a file that will not decode throws naming it. */
export function decodeFile(d: Descriptor, file: string, text = readText(file)): { text: string; rows: CsvRow[] } {
  try {
    return { text, rows: decodeRows(text, columnsOf(d)) }
  } catch (e) {
    throw new Error(`${path.relative(process.cwd(), file)}: ${(e as Error).message}`, { cause: e })
  }
}

/** Does `file` read as a row file of `d`? A `.csv` beside a file collection's records is a format change's half only then. */
export function readsAsRows(d: Descriptor, file: string): boolean {
  try {
    return !!decodeRows(readText(file), columnsOf(d))
  } catch {
    return false
  }
}

/** One row's fields, a copy. */
export function readRow(d: Descriptor, file: string, id: string): Fields {
  const row = exactFile(d, file, id) ? readRows(d, file).get(localOf(id)) : undefined
  if (!row) throw new Error(`${d.name}/${id}: no such record`)
  return structuredClone(row)
}

/** Is this row in its file? Uniqueness is per file: the same local id in two files is two records. */
export const hasRow = (d: Descriptor, file: string, id: string): boolean =>
  exactFile(d, file, id) && readRows(d, file).has(localOf(id))

/** The 1-based line a row starts on, or 0. For a message, never for identity. */
export function lineOf(d: Descriptor, file: string, id: string): number {
  return decodeFile(d, file).rows.find(r => r.id === localOf(id))?.line ?? 0
}

/**
 * Every row of the collection's folder `dir`, each file read once and no id index built. `within` (an
 * id prefix) skips the files no id that starts with it can be in; `seen` gets each
 * file's mtime before it is read, for the id memo's key. The rows come IN THE ORDER A FOLDER OF FILES
 * WOULD BE WALKED, not file by file: an unsorted `dt list` is part of what a storage format may not
 * change, and the rows of `2026.<suffix>.csv` and `2026/03.<suffix>.csv` interleave in it. `onError`
 * skips a file that will not decode instead of throwing, for the readers that must survive one.
 */
export function rowsOf(
  dir: string,
  d: Descriptor,
  within = "",
  seen?: Map<string, number>,
  onError?: (file: string, e: Error) => void
): { id: string; file: string; fields: Fields }[] {
  if (!fs.existsSync(dir)) return []
  const tail = `.${storageOf(d).suffix}.csv`
  const out = []
  for (const file of walk(dir, seen)) {
    const rel = path.relative(dir, file).split(path.sep).join("/")
    const container = rel.slice(0, -tail.length)
    // a row's id is `<container>/<local id>`, and a local id holds no slash
    const can = `${container}/`.startsWith(within) || `${container}/` === within.slice(0, within.lastIndexOf("/") + 1)
    if (!rel.endsWith(tail) || !can) continue
    seen?.set(file, fs.statSync(file).mtimeMs)
    let rows = new Map<string, Fields>()
    try {
      rows = readRows(d, file)
    } catch (e) {
      if (!onError) throw e
      onError(file, e as Error)
    }
    for (const [local, fields] of rows) out.push({ id: `${container}/${local}`, file, fields: structuredClone(fields) })
  }
  const key = (id: string): string[] => id.split("/").map((s, i, all) => (i === all.length - 1 ? s + tail : s))
  return out.sort((a, b) => walkOrder(key(a.id), key(b.id)))
}

/** Folder by folder, names sorted; a row's last segment compares as the file name it would be (`t1-b.` before `t1.`). */
function walkOrder(A: string[], B: string[]): number {
  for (let i = 0; i < Math.min(A.length, B.length); i++) if (A[i] !== B[i]) return A[i] < B[i] ? -1 : 1
  return A.length - B.length
}

/**
 * Replace a file in one rename. The temp name starts with a dot, which the collection walk skips
 * before it stats anything: with the shared `<file>.tmp-<pid>` name, a second process listing the
 * folder met the temp file between its readdir and its stat and died on ENOENT (four writers).
 */
function replaceFile(file: string, text: string): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp-${process.pid}`)
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
  drop(file)
}

const written = new Map<string, Set<string>>()

/**
 * The rows this process wrote, by file and local id, since the last call — and forget them. A write that
 * commits itself publishes these, and no other pending row of their files (`refusePendingRows`).
 */
export function takeWritten(): Map<string, Set<string>> {
  const out = new Map(written)
  written.clear()
  return out
}

/** Every row file under the folder `dir`, none of them read. */
export const rowFilesIn = (dir: string, d: Descriptor): string[] =>
  fs.existsSync(dir) ? [...walk(dir)].filter(f => f.endsWith(`.${storageOf(d).suffix}.csv`)) : []

/**
 * Read a file's rows from disk, never from the cache — decoded under `readAs`, the descriptor the file
 * was written under, when a field verb has just changed `d` — map them, write it canonical under `d`;
 * hand back the undo.
 */
export function rewrite(d: Descriptor, file: string, fn: (rows: CsvRow[]) => CsvRow[], readAs = d): Undo {
  const previous = fs.existsSync(file) ? decodeFile(readAs, file) : null
  const rows = fn(previous ? previous.rows : [])
  const text = encodeRows(columnsOf(d), rows)
  // the rows this write changed, for the check of a write that commits itself (`takeWritten`)
  const was = new Map(previous?.rows.map(r => [r.id, JSON.stringify(r.fields)]))
  const mine = written.get(path.resolve(file)) ?? new Set<string>()
  for (const r of rows) if (was.get(r.id) !== JSON.stringify(r.fields) || !was.delete(r.id)) mine.add(r.id)
  written.set(path.resolve(file), new Set([...mine, ...was.keys()]))
  fs.mkdirSync(path.dirname(file), { recursive: true })
  replaceFile(file, text)
  return () => {
    if (previous !== null) return replaceFile(file, previous.text)
    fs.rmSync(file, { force: true })
    drop(file)
  }
}

/**
 * Put, replace or remove ONE row; call it inside the write lock. `expect` is the row the caller based
 * its change on (`null`: no such row; `undefined`: no check). When the file says otherwise somebody
 * else wrote the row in between, and nothing is written. Every other row is re-encoded from its
 * decoded value, which for a canonical file is its own bytes. THE FILE STAYS when its last row goes,
 * as its header: deleting it made any change to that file on another branch a modify/delete
 * conflict, which git settles without ever calling the merge.
 */
export function writeRow(d: Descriptor, file: string, id: string, next: Fields | null, expect?: Fields | null): Undo {
  const local = localOf(id)
  if (!path.resolve(file).endsWith(path.sep + path.join(...fileName(d, containerOf(d, id)).split("/"))))
    throw new Error(`${d.name}/${id} is not a row of ${path.basename(file)} — nothing was written.`)
  return rewrite(d, file, rows => {
    const had = rows.find(r => r.id === local)
    if (expect !== undefined && JSON.stringify(had?.fields ?? null) !== JSON.stringify(expect))
      throw new Error(
        `${d.name}/${id} changed on disk since it was read — nothing was written. Read it again and retry.`
      )
    const rest = rows.filter(r => r.id !== local)
    return next ? [...rest, { id: local, fields: next }] : rest
  })
}

/** Replace or remove (`null`) several rows of ONE file in one write. A row the file lacks is not added. */
export function writeRows(d: Descriptor, file: string, changes: Map<string, Fields | null>): Undo {
  const byLocal = new Map([...changes].map(([id, f]) => [localOf(id), f]))
  return rewriteRows(d, file, (fields, local) => (byLocal.has(local) ? (byLocal.get(local) as Fields | null) : fields))
}

type RowMap = (fields: Fields, localId: string) => Fields | null

/** Map every row of a file (`null` drops it) and write the file canonical, in one write; `readAs` as for `rewrite`. */
export function rewriteRows(d: Descriptor, file: string, fn: RowMap, readAs = d): Undo {
  const map = (rows: CsvRow[]) => rows.map(r => ({ id: r.id, fields: fn(r.fields, r.id) })).filter(r => r.fields)
  return rewrite(d, file, map as (rows: CsvRow[]) => CsvRow[], readAs)
}

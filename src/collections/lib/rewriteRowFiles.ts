import { Store } from "../../store/Store.ts"
import path from "node:path"
import { isRows, lineOf, readRows, rewriteRows, rowFilesIn } from "../../store/lib/rowFile.ts"
import { columnsOf, decodeRows, encodeRows } from "../../record/rowsCsv.ts"
import type { CsvColumn } from "../../record/rowsCsv.ts"
import { refusePendingRows } from "../../store/lib/pendingRows.ts"
import type { Fields, Workspace } from "../../types.ts"

/** `<old kind>><new kind>`, two different scalar kinds: a JSON cell (a list, a map) keeps its value. */
const RECAST = /^(string|integer|number|boolean)>(?!\1$)(string|integer|number|boolean)$/

/**
 * A field verb's other half for a row collection, run AFTER its gate compile: each row file of
 * `collection`, read under the descriptor `store` still holds (the header the file was written with),
 * is written canonical under the one just compiled, `map` applied to each row (`null`: unchanged). A
 * file whose header stays and none of whose rows change is not written. Without it the files keep the
 * old header, and the next read refuses a column no field declares. On a throw, what was written is put back.
 */
export function rewriteRowFiles(
  ws: Workspace,
  store: Store,
  collection: string,
  map: (fields: Fields) => Fields | null = () => null
): { files: string[]; records: number; undo: () => void } {
  const before = store.descriptor(collection)
  const undos: (() => void)[] = []
  const out = { files: [] as string[], records: 0, undo: () => undos.reverse().forEach(u => u()) }
  if (!isRows(before)) return out
  const d = new Store(ws).descriptor(collection)
  const same = JSON.stringify(columnsOf(d)) === JSON.stringify(columnsOf(before))
  // a column changed between two scalar types reads each cell's TEXT under the new one, as a file
  // record's value is read again: `12` is the integer 12, the integer 0 the string `0`
  const was = new Map(columnsOf(before).map(c => [c.name, c]))
  const recast = columnsOf(d).filter(c => RECAST.test(`${(was.get(c.name) ?? c).kind}>${c.kind}`))
  // a cell the new type would write as other text (`1.50`, `1e3`, a 17-digit number) refuses the verb: counted, no value
  const lost = { n: 0, at: "" }
  const cast = (c: CsvColumn, f: Fields, file: string, local: string): unknown => {
    const at = () => `${path.relative(process.cwd(), file)}: line ${lineOf(before, file, local)}: field ${c.name}`
    const text = (col: CsvColumn, v: unknown) => encodeRows([col], [{ id: local, fields: { [c.name]: v } }])
    try {
      const v = decodeRows(text(was.get(c.name), f[c.name]), [c])[0].fields[c.name]
      if (text(c, v) !== text(was.get(c.name), f[c.name]) && !lost.n++) lost.at = `${at()} as ${c.kind}`
      return v
    } catch {
      throw new Error(`${at()} cannot be read as ${c.kind} — nothing was written.`)
    }
  }
  const next = (f: Fields, file: string, local: string): Fields => {
    const m = map(f)
    if (m) out.records++
    return { ...(m ?? f), ...Object.fromEntries(recast.map(c => [c.name, cast(c, m ?? f, file, local)])) }
  }
  const files = rowFilesIn(store.dir(before), before).filter(
    file => !same || [...readRows(before, file).values()].some(f => map(structuredClone(f)))
  )
  // the verb commits what it writes, and a row file is published whole: one holding a pending row is refused
  refusePendingRows(store, files, "Nothing was written.")
  try {
    for (const file of files) {
      undos.push(rewriteRows(d, file, (f, local) => next(f, file, local), before))
      out.files.push(file)
    }
    if (lost.n) throw new Error(`${lost.at}: ${lost.n} cell(s) would change their text — nothing was written.`)
  } catch (e) {
    out.undo()
    throw e
  }
  return out
}

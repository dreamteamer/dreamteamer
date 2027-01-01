import { Store } from "../../store/Store.ts"
import { isRows, readRows, rewriteRows, rowFilesIn } from "../../store/lib/rowFile.ts"
import { columnsOf } from "../../record/rowsCsv.ts"
import { refusePendingRows } from "../../store/lib/pendingRows.ts"
import type { Fields, Workspace } from "../../types.ts"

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
  const next = (f: Fields): Fields => {
    const m = map(f)
    if (m) out.records++
    return m ?? f
  }
  const files = rowFilesIn(store.dir(before), before).filter(
    file => !same || [...readRows(before, file).values()].some(f => map(structuredClone(f)))
  )
  // the verb commits what it writes, and a row file is published whole: one holding a pending row is refused
  refusePendingRows(store, files, "Nothing was written.")
  try {
    for (const file of files) {
      undos.push(rewriteRows(d, file, next, before))
      out.files.push(file)
    }
  } catch (e) {
    out.undo()
    throw e
  }
  return out
}

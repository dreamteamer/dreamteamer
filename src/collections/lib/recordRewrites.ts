import fs from "node:fs"
import type { RecordRewrite } from "./types.ts"
import type { Store } from "../../store/Store.ts"
import { bodyFieldOf } from "../../record/descriptor.ts"
import { parseRecord } from "../../record/records.ts"
import type { Fields } from "../../types.ts"
import { isRows } from "../../store/lib/rowFile.ts"

/** Records of `collection` a value-level rewrite would change, with the fields it would write. */
export function recordRewrites(
  store: Store,
  collection: string,
  rewrite: (fields: Fields) => Fields | null
): RecordRewrite[] {
  const d = store.descriptors.get(collection)
  if (!d || !store.canRewrite(collection)) return []
  const bf = bodyFieldOf(d)
  const out: RecordRewrite[] = []
  for (const [id, file] of store.ids(collection)) {
    let fields: Fields
    // a record that will not parse is skipped: `check` already reports it, and one bad record must
    // not wall off a schema change
    try {
      fields = isRows(d) ? store.read(collection, id).fields : parseRecord(file, d, bf)
    } catch {
      continue
    }
    const next = rewrite(fields)
    // the previous text goes with it, so a rewrite re-emits only the key it changed; rows are written
    // after the gate compile instead (rewriteRowFiles), and are here to be counted
    if (next) out.push({ file, fields: next, text: isRows(d) ? "" : fs.readFileSync(file, "utf8") })
  }
  return out
}

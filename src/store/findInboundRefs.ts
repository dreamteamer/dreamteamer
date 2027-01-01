import fs from "node:fs"
import path from "node:path"
import type { Store } from "./Store.ts"
import { readRows, rowFilesOf } from "./lib/rowFile.ts"

export function findInboundRefs(store: Store, ref: string): string[] {
  return [...inboundCounts(store, ref).keys()]
}

/**
 * Who names `ref`, and how many times: a file by its workspace-relative path, a row by its
 * `<collection>/<id>`. A row file holds many records, so naming the file would name every row in it
 * and count one where there are several.
 */
export function inboundCounts(store: Store, ref: string): Map<string, number> {
  const re = store.refRegex(ref)
  const rowFile = rowFilesOf(store)
  const hits = new Map<string, number>()
  const count = (key: string, text: string): void => {
    const n = (text.match(re) ?? []).length
    if (n) hits.set(key, n)
  }
  for (const f of store.recordFiles()) {
    const rf = rowFile(f)
    if (!rf) count(path.relative(store.root, f), fs.readFileSync(f, "utf8"))
    else
      for (const [local, fields] of readRows(rf.d, f, ref))
        count(`${rf.d.name}/${rf.container}/${local}`, JSON.stringify(Object.values(fields)))
  }
  return hits
}

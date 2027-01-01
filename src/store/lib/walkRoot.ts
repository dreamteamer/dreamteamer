import type { Descriptor } from "../../types.ts"
import fs from "node:fs"
import { storageOf } from "../../record/storageOf.ts"
import path from "node:path"
import { walk } from "../../lib/walk.ts"
import { idFromRecordPath } from "../../record/idFromRecordPath.ts"
import type { Store } from "../Store.ts"
import { isRows, rowsOf } from "./rowFile.ts"

export function* walkRoot(
  store: Store,
  d: Descriptor,
  root: string,
  seen?: Map<string, number>
): Generator<[id: string, file: string]> {
  if (!fs.existsSync(root)) return
  if (storageOf(d).shape === "folder") {
    if (seen) seen.set(root, fs.statSync(root).mtimeMs)
    for (const e of fs.readdirSync(root).sort()) {
      if (e.startsWith(".")) continue
      const main = path.join(root, e, storageOf(d).entry ?? "SKILL.md")
      if (fs.existsSync(main)) yield [e, main]
    }
    return
  }
  // one pair per row; each file's own mtime goes into `seen`, so an edit in place moves the memo key
  if (isRows(d)) {
    for (const r of rowsOf(root, d, undefined, seen)) yield [r.id, r.file]
    return
  }
  for (const f of walk(root, seen)) {
    const id = idFromRecordPath(d, path.relative(root, f))
    if (id !== null) yield [id, f]
  }
}

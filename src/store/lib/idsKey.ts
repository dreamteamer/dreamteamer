import type { Descriptor } from "../../types.ts"
import fs from "node:fs"
import { placementOf } from "../../record/placement.ts"
import { dirTreeStamps } from "./dirTreeStamps.ts"
import type { Store } from "../Store.ts"

/**
 * The validity key of a collection's id memo. A plain collection is keyed on the mtime of every
 * directory its last walk READ (`dirs`, recorded by `walk`): a record another writer adds to or
 * removes from any of them — `2026/11/` beside a record already there, or a folder that was empty —
 * moves that directory's mtime, and a new or vanished subfolder moves its parent's. One stat per
 * directory and no directory read, so a warm `ids()` costs what it did when only the top folder was
 * stamped, plus a stat per subfolder. With no `dirs` (nothing walked yet) the top folder alone.
 */
export function idsKey(store: Store, d: Descriptor, dirs?: string[]): string {
  if (!placementOf(d)) return `${store.gitHead()}:${(dirs ?? [store.dir(d)]).map(stamp).join(",")}`
  // A placed collection's records sit three levels down in folders this process did not create,
  // and another writer (an agent, the editor, a hand) adds or removes one without touching a
  // root's own mtime — so a root-mtime key served a long-lived Store a stale index (R4). Every
  // DIRECTORY in every root is stamped instead: O(directories), which is small, and a new or
  // vanished folder changes the string as surely as a changed one.
  const roots = store.recordDirs(d)
  return `${store.gitHead()}:${roots.map(dirTreeStamps).join("|")}`
}

/** A directory's mtime as the key spells it, or `-` once it is gone. */
function stamp(p: string): string {
  try {
    return String(fs.statSync(p).mtimeMs)
  } catch {
    return "-"
  }
}

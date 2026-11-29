import fs from "node:fs"
import { placementOf } from "../record/placement.ts"
import type { Store } from "./Store.ts"

export function ids(store: Store, collection: string): Map<string, string> {
  const d = store.descriptor(collection)
  const dir = store.dir(d)
  if (!store.recordDirs(d).some(p => fs.existsSync(p))) return new Map()
  // memoized per collection, keyed by (HEAD sha, the mtime of every directory the last walk read —
  // see idsKey): every tool write commits (HEAD moves) and every store mutation clears or restates
  // its entry; another writer's add or removal anywhere in the tree moves a directory's mtime, so a
  // long-lived Store (an app's engine process, an editor's host) sees it on the next call. What the
  // key does not cover is a record's CONTENT, which read() always takes from disk.
  const hit = store._idsCache.get(collection)
  if (placementOf(d)) {
    // a placed key reads the whole tree: build it once, compare it, and store that same key
    const key = store._idsKey(d)
    if (hit?.key === key) return hit.ids
    const ids = store._walkIds(d, dir)
    store._idsCache.set(collection, { key, ids })
    return ids
  }
  if (hit && hit.key === store._idsKey(d, hit.dirs)) return hit.ids
  // the stamps are the ones the walk took BEFORE reading each directory, never a stat after it: a
  // file that lands in a directory once it was read moves that directory past its recorded stamp,
  // and the next call walks again instead of absorbing the file into the key
  const seen = new Map<string, number>()
  const ids = store._walkIds(d, dir, seen)
  const key = `${store.gitHead()}:${[...seen.values()].map(String).join(",")}`
  store._idsCache.set(collection, { key, ids, dirs: [...seen.keys()] })
  return ids
}

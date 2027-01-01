import { execFileSync } from "node:child_process"
import { assertInRepo, repoOf } from "./history.ts"
import { trackedPaths } from "./lib/trackedPaths.ts"
import type { Store } from "../store/Store.ts"
import { commitArg } from "../lib/git/commitArg.ts"
import { isRows, localOf } from "../store/lib/rowFile.ts"
import { rowChange, rowDiff } from "./lib/rowHistory.ts"

/** The patch one revision applied to this record. `hash~1` means the ROOT commit has no diff. */
export function historyDiff(
  store: Store,
  collection: string,
  id: string,
  hash = "HEAD"
): { hash: string; path: string; diff: string } {
  commitArg(hash)
  const { file } = store.read(collection, id),
    descriptor = store.descriptor(collection)
  assertInRepo(descriptor, collection, id)
  const cwd = repoOf(store, descriptor, file)
  const paths = trackedPaths(store, file, cwd)
  const diff = execFileSync("git", ["diff", "--end-of-options", `${hash}~1`, hash, "--", ...paths], { cwd }).toString()
  // a row: its changed fields, asked only when git says the file changed (and, as for a file, a bad hash throws)
  const row = isRows(descriptor) && diff && rowChange(descriptor, cwd, hash, paths[0], paths[0], localOf(id))
  return { hash, path: paths.join(", "), diff: isRows(descriptor) ? rowDiff(row || undefined, paths[0], id) : diff }
}

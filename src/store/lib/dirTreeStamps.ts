import fs from "node:fs"
import path from "node:path"

/**
 * One string that changes whenever a directory anywhere under `dir` gains or loses an entry — the
 * mtime of every directory in the tree, in walk order. Directories only: files are not stat'ed, so
 * this costs O(directories), not O(records). What a placed collection's id memo is keyed on, because
 * a root directory's own mtime says nothing about a file dropped three levels down (R4).
 */
export function dirTreeStamps(dir: string): string {
  // ONE WALK A READ BATCH per directory (withSharedWalks). Every collection placed under one parent shares
  // that parent's root, and ids() builds its key on every call: a read that touches many of them (a nav, a
  // count of each) walked the same tree once per collection per call — measured, 918,656 directory reads for
  // one nav read of a workspace with 367 placed collections. Inside a batch the walk is shared; outside one,
  // every call walks, so a file another writer drops is seen by the very next call, as before.
  if (depth === 0) return walk(dir)
  const hit = shared.get(dir)
  if (hit !== undefined) return hit
  const stamps = walk(dir)
  shared.set(dir, stamps)
  return stamps
}

/** The walks of the open read batch, by directory, and how deep the batches nest. */
const shared = new Map<string, string>()
let depth = 0

/**
 * Run `fn` as one read batch: every placed collection's key in it reuses one walk of each root, a consistent view
 * of the folders for the whole batch. For a host answering one request (a nav, a page of counts); a write inside
 * the batch forgets the shared walks (forgetTreeStamps), so nothing after it is keyed on stamps from before it.
 */
export function withSharedWalks<T>(fn: () => T): T {
  depth++
  try {
    return fn()
  } finally {
    if (--depth === 0) shared.clear()
  }
}

/** Forget the batch's shared walks: whenever this process writes to the store. */
export function forgetTreeStamps(): void {
  shared.clear()
}

function walk(dir: string): string {
  const out: string[] = []
  const visit = (d: string): void => {
    let st
    try {
      st = fs.statSync(d)
    } catch {
      return
    }
    out.push(`${path.basename(d)}@${st.mtimeMs}`)
    let entries
    try {
      entries = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith(".")) visit(path.join(d, e.name))
  }
  visit(dir)
  return out.join(",")
}

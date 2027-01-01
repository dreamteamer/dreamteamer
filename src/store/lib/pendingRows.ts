// What is pending in a row file, row by row. A row file is published whole, so `git status` can only say
// that the FILE changed; which rows did is read from the two versions of it, at HEAD and on disk. What
// publishing decides from that — `dt commit`'s refusal, and the same refusal for a verb that commits by
// itself — is worded in one place, below.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { QUIET } from "../../lib/consts.ts"
import { columnsOf, decodeRows } from "../../record/rowsCsv.ts"
import { storageOf } from "../../record/storageOf.ts"
import type { Descriptor, Fields } from "../../types.ts"
import type { Store } from "../Store.ts"
import { localOf, readText, rowFilesOf } from "./rowFile.ts"

export interface RowChange {
  /** the local id, or the full id from `pendingRows` */
  id: string
  verb: "add" | "set" | "rm"
  was: Fields | null
  now: Fields | null
}

/**
 * The rows that differ between two versions of one row file (`null`: the file is absent there). A
 * header naming a field the descriptor no longer has (a version from before a field verb) is read with
 * that column as text, so an old version still compares: its rows differ, as they did.
 */
export function diffRows(d: Descriptor, was: string | null, now: string | null): RowChange[] {
  const decode = (text: string | null): Map<string, Fields> => {
    if (!text) return new Map()
    const known = columnsOf(d)
    const header = text
      .slice(0, text.search(/\r?\n|$/))
      .split(",")
      .slice(1)
    const extra = header.filter(h => !known.some(c => c.name === h)).map(name => ({ name, kind: "string" as const }))
    return new Map(decodeRows(text, [...known, ...extra]).map(r => [r.id, r.fields]))
  }
  const [a, b] = [decode(was), decode(now)]
  const out: RowChange[] = []
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const [x, y] = [a.get(id) ?? null, b.get(id) ?? null]
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ id, verb: !x ? "add" : !y ? "rm" : "set", was: x, now: y })
  }
  return out
}

/** A file's text at a revision of the repo at `cwd`, or null when that revision does not have it. */
export function textAt(cwd: string, rev: string, repoRel: string): string | null {
  try {
    // a row file can pass execFileSync's 1 MiB default, which fails as if the file were not there
    return execFileSync("git", ["show", `${rev}:${repoRel}`], { cwd, stdio: QUIET, maxBuffer: 1 << 30 }).toString()
  } catch {
    return null
  }
}

/**
 * The pending rows of one row file, `repoRel` to its repo `repo` (workspace-relative, `.` the
 * workspace), each with its full id: decoded from the file at HEAD and on disk. Opens that file only.
 * A path that is not a row file has none.
 */
export function pendingRows(
  store: Store,
  repoRel: string,
  repo = ".",
  as?: { d: Descriptor; container: string } // a row file its collection no longer keeps rows in
): (RowChange & { collection: string })[] {
  const file = path.resolve(store.root, repo, repoRel)
  const at = as ?? rowFilesOf(store)(file)
  if (!at) return []
  const now = fs.existsSync(file) ? readText(file) : null
  let changed: RowChange[]
  try {
    changed = diffRows(at.d, textAt(path.resolve(store.root, repo), "HEAD", repoRel), now)
  } catch (e) {
    throw new Error(`${path.relative(process.cwd(), file)}: ${(e as Error).message}`, { cause: e })
  }
  return changed.map(r => ({
    ...r,
    collection: at.d.name,
    id: `${at.container}/${r.id}`,
  }))
}

/**
 * The refusal, and its two ways on. A row file is the unit a commit publishes, so a file holding a
 * pending row that this command did not name cannot be published without publishing that row too —
 * whoever wrote it. `named` is what the command itself publishes, so the first way on is one command.
 */
export function pendingRefusal(file: string, left: string[], named: string[], done: string): Error {
  return new Error(
    `${file} also holds pending rows this command does not publish: ${left.join(", ")}. A row file is published whole, so either publish them together on purpose (dreamteamer commit ${[...named, ...left].join(" ")}), or work in separate git worktrees. ${done}`
  )
}

/**
 * For a verb that commits by itself: refuse when one of the row files it must write holds a pending row
 * that is not one of the rows this command writes (`own`: file → local ids), naming both ways on.
 */
export function refusePendingRows(store: Store, files: string[], done: string, own = new Map<string, Set<string>>()) {
  const rowFile = rowFilesOf(store)
  for (const file of files) {
    const at = rowFile(file)
    if (!at) continue
    const repo = storageOf(at.d).repo
    const rel = path.relative(path.resolve(store.root, repo), file).split(path.sep).join("/")
    const left = pendingRows(store, rel, repo).filter(r => !own.get(path.resolve(file))?.has(localOf(r.id)))
    if (left.length)
      throw pendingRefusal(
        path.relative(store.root, file),
        left.map(r => `${r.collection}/${r.id}`),
        [],
        done
      )
  }
}

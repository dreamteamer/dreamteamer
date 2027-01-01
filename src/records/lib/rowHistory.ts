// The past of one row of a `storage.format: csv` collection. Its file's commits are every row's, so a
// commit is the row's only when the row differs on its two sides, decoded.
import { execFileSync } from "node:child_process"
import { QUIET } from "../../lib/consts.ts"
import { dump } from "../../lib/yaml.ts"
import { diffRows, textAt } from "../../store/lib/pendingRows.ts"
import type { RowChange } from "../../store/lib/pendingRows.ts"
import { localOf } from "../../store/lib/rowFile.ts"
import { sortKeys } from "../../record/rowsCsv.ts"
import { storageOf } from "../../record/storageOf.ts"
import type { Descriptor, Fields } from "../../types.ts"

type Commit = { hash: string; author: string; date: string; subject: string }
const git = (cwd: string, args: string[]): string => execFileSync("git", args, { cwd, stdio: QUIET }).toString()
/** The row's line, its id matched literally (`-G` reads an extended regular expression). */
const lineRe = (local: string): string => `^${local.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(,|$)`

/** The change one commit made to the row `local` of `file`. */
export function rowChange(d: Descriptor, cwd: string, hash: string, file: string, local: string) {
  return diffRows(d, textAt(cwd, `${hash}~1`, file), textAt(cwd, hash, file)).find(r => r.id === local)
}

/**
 * Newest first: the commits whose patch touches a line starting with the row's id (`git log -G`), each
 * kept only when the row's values differ on its two sides — a line rewritten with no value changed (a
 * column added) is not the row's past. The commit that added the row continues with the row it was
 * renamed from (`formerOf`). Never `--follow`: it takes a new file that resembles another month's for a
 * copy of it, and continues with that month's row of the same local id.
 */
export function rowHistory(d: Descriptor, cwd: string, dir: string, rel: string, id: string): Commit[] {
  const out: Commit[] = []
  let [file, local, from] = [rel, localOf(id), "HEAD"]
  while (from) {
    const args = ["log", "--format=%H%x00%an%x00%aI%x00%s", "-G", lineRe(local), "--end-of-options", from, "--", file]
    const log = git(cwd, args)
    from = ""
    for (const entry of log.split("\n").filter(Boolean)) {
      const [hash, author, date, subject] = entry.split("\0")
      const change = rowChange(d, cwd, hash, file, local)
      if (!change) continue
      out.push({ hash, author, date, subject })
      const former = change.verb === "add" && formerOf(d, cwd, dir.replaceAll("\\", "/"), hash, file, change)
      if (former) {
        ;[file, local, from] = [former.file, former.id, `${hash}~1`]
        break
      }
    }
  }
  return out
}

/**
 * The row that `hash` renamed to `added`: the ONE row the commit removed from the collection with every
 * field equal, when it added no second such row. An equal `created` alone says nothing (an import stamps
 * all its rows in one second), and with two candidates nothing says which, so neither has a former. A
 * file git sees moved settles its own rows by local id; one moved from another folder is a renamed
 * collection, whose references to itself were rewritten, so there the values are not compared.
 */
function formerOf(d: Descriptor, cwd: string, dir: string, hash: string, file: string, added: RowChange) {
  const tail = `.${storageOf(d).suffix}.csv`
  // a rename rewrites the row's reference to itself, so that one value is compared as "itself"
  const key = (at: string, id: string, f: Fields | null): string =>
    JSON.stringify(sortKeys(f)).replaceAll(`"${d.name}/${at.slice(dir.length + 1, -tail.length)}/${id}"`, "itself")
  const mine = key(file, added.id, added.now)
  const tree = ["diff-tree", "--no-commit-id", "--root", "-r", "-M", "--name-status", hash]
  const files = git(cwd, ["-c", "core.quotePath=false", ...tree])
    .split("\n")
    .map(l => l.split("\t").slice(1)) // [path] or, moved, [old, new]
  const rowsAt = (rev: string, at: string) => diffRows(d, null, textAt(cwd, rev, at)).map(r => ({ ...r, file: at }))
  const old = files.find(([was, now]) => was !== file && now === file)?.[0]
  const moved = old && rowsAt(`${hash}~1`, old).find(r => r.id === added.id)
  if (moved && (!old.startsWith(`${dir}/`) || key(old, moved.id, moved.now) === mine)) return moved
  const changed = [...new Set(files.flat())]
    .filter(f => f.startsWith(`${dir}/`) && f.endsWith(tail))
    .flatMap(f => diffRows(d, textAt(cwd, `${hash}~1`, f), textAt(cwd, hash, f)).map(r => ({ ...r, file: f })))
    .filter(r => r.verb !== "set" && key(r.file, r.id, r.was ?? r.now) === mine)
  return changed.length === 2 ? changed.find(r => r.verb === "rm") : undefined
}

/** A row's changed fields in a unified diff's shape: the file, the row, a `-`/`+` line per YAML line of a field. */
export function rowDiff(change: RowChange | undefined, path: string, id: string): string {
  if (!change) return ""
  const lines = (sign: string, f: Fields | null, k: string): string[] =>
    f?.[k] === undefined
      ? []
      : dump({ [k]: f[k] })
          .trimEnd()
          .split("\n")
          .map(l => sign + l)
  const keys = [...new Set([...Object.keys(change.was ?? {}), ...Object.keys(change.now ?? {})])]
  const changed = keys.filter(k => JSON.stringify(change.was?.[k]) !== JSON.stringify(change.now?.[k]))
  const body = changed.flatMap(k => [...lines("-", change.was, k), ...lines("+", change.now, k)])
  return [`--- a/${path}`, `+++ b/${path}`, `@@ ${id} @@`, ...body, ""].join("\n")
}

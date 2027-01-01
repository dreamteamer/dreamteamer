// The past of one row of a `storage.format: csv` collection. Its file's commits are every row's, so a
// commit is the row's only when the row differs on its two sides, decoded.
import { execFileSync } from "node:child_process"
import { QUIET } from "../../lib/consts.ts"
import { dump } from "../../lib/yaml.ts"
import { diffRows, textAt } from "../../store/lib/pendingRows.ts"
import type { RowChange } from "../../store/lib/pendingRows.ts"
import { localOf } from "../../store/lib/rowFile.ts"
import type { Descriptor, Fields } from "../../types.ts"

type Commit = { hash: string; author: string; date: string; subject: string }
const git = (cwd: string, args: string[]): string => execFileSync("git", args, { cwd, stdio: QUIET }).toString()
/** The row's line, its id matched literally (`-G` reads an extended regular expression). */
const lineRe = (local: string): string => `^${local.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(,|$)`

/** The change one commit made to the row `local`, between `was` at its parent and `now` at it. */
export function rowChange(d: Descriptor, cwd: string, hash: string, was: string, now: string, local: string) {
  return diffRows(d, textAt(cwd, `${hash}~1`, was), textAt(cwd, hash, now)).find(r => r.id === local)
}

/**
 * Newest first: the commits whose patch touches a line starting with the row's id (`git log -G`,
 * following the file as `--follow` follows a record's), each kept only when the row's values differ on
 * its two sides — a line rewritten with no value changed (a column added) is not the row's past. The
 * commit that added the row continues, as `--follow` continues through a file's rename, with the row
 * that commit removed from the collection that shares the most values with it, at least half.
 */
export function rowHistory(d: Descriptor, cwd: string, dir: string, rel: string, id: string): Commit[] {
  const out: Commit[] = []
  let [file, local, from] = [rel, localOf(id), "HEAD"]
  while (from) {
    const args = ["log", "--follow", "--name-status", "--format=%x01%H%x00%an%x00%aI%x00%s", "-G", lineRe(local)]
    const log = git(cwd, [...args, "--end-of-options", from, "--", file])
    from = ""
    for (const entry of log.split("\x01").slice(1)) {
      const [head, ...status] = entry.split("\n").filter(Boolean)
      const [hash, author, date, subject] = head.split("\0")
      const paths = (status[0] ?? "").split("\t").slice(1) // [path] or, renamed, [old, new]
      const change = rowChange(d, cwd, hash, paths[0], paths.at(-1), local)
      if (!change) continue
      out.push({ hash, author, date, subject })
      const former = change.verb === "add" && formerOf(d, cwd, dir, hash, change.now)
      if (former) {
        ;[file, local, from] = [former.file, former.id, `${hash}~1`]
        break
      }
    }
  }
  return out
}

function formerOf(d: Descriptor, cwd: string, dir: string, hash: string, row: Fields) {
  const share = (was: Fields): number => {
    const keys = new Set([...Object.keys(was), ...Object.keys(row)])
    return [...keys].filter(k => JSON.stringify(was[k]) === JSON.stringify(row[k])).length / keys.size
  }
  const files = git(cwd, [
    "diff-tree",
    "--no-commit-id",
    "--root",
    "-r",
    "-M",
    "--name-status",
    hash,
    "--",
    dir.replaceAll("\\", "/"),
  ])
  const gone = files
    .split("\n")
    .map(l => l.split("\t"))
    .flatMap(([, was, now = was]) =>
      (was ? diffRows(d, textAt(cwd, `${hash}~1`, was), textAt(cwd, hash, now)) : [])
        .filter(r => r.verb === "rm")
        .map(r => ({ id: r.id, file: was, share: share(r.was ?? {}) }))
    )
  return gone.filter(r => r.share >= 0.5).sort((a, b) => b.share - a.share)[0]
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

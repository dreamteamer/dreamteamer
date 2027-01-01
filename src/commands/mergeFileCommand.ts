import fs from "node:fs"
import { mergeRowsText } from "../record/mergeRows.ts"

/**
 * `dt merge-file %O %A %B` — plumbing: the merge driver git runs on a row file (`dt install` registers
 * it). It opens no workspace and reads no descriptor, so it works mid-merge from any directory: the three
 * texts merged by row and column name, the result written over %A, exit 1 on a conflict. Each clash is
 * named by row id and field, as git names a file — never a cell value.
 */
export function mergeFileCommand([base, ours, theirs]: string[]): number {
  if (!theirs) throw new Error("usage: dt merge-file <base> <ours> <theirs> — what git runs as the merge driver")
  const read = (f: string): string => fs.readFileSync(f, "utf8")
  const { text, conflicts } = mergeRowsText(read(base), read(ours), read(theirs))
  fs.writeFileSync(ours, text)
  for (const c of conflicts) console.error(`✖ row ${c.id}: ${c.fields.join(", ")}`)
  return conflicts.length ? 1 : 0
}

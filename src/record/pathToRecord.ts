import { escapeRe } from "../lib/escapeRe.ts"
import { recordIdOf } from "./idFromRecordPath.ts"
import { placedChildAt } from "./lib/placedChildAt.ts"
import { storageOf } from "./storageOf.ts"
import type { Descriptor, Descriptors } from "../types.ts"

/**
 * map a workspace-relative path to {collection, id} via storage.path longest-prefix
 * match + suffix/format (file shape) or entry (folder shape). non-records → null. A row file maps to
 * its container: which rows changed is read from the file (`pendingRows`, `diffRows`).
 */
export function pathToRecord(descriptors: Descriptors, relPath: string): { collection: string; id: string } | null {
  let best: { d: Descriptor; base: string } | null = null // the longest root
  for (const d of descriptors.values()) {
    if (storageOf(d).runtime) continue // runtime entities aren't item events
    if (storageOf(d).unavailable) continue // its path is still the template — a literal `${env:…}/` folder is nobody's record
    const base = storageOf(d).path
    if (!base || !relPath.startsWith(base + "/")) continue
    if (best && base.length <= best.base.length) continue
    best = { d, base }
  }
  if (!best) return null
  const rest = relPath.slice(best.base.length + 1)
  const d = best.d
  if (storageOf(d).shape === "folder") {
    const entry = storageOf(d).entry ?? "SKILL.md"
    // `<id>/<entry>` is the parent's own record; anything deeper may be a record of a collection
    // stored UNDER it (`<id>/meetings/2026/10/kickoff.meeting.md`), which the longest-prefix match
    // above can never see because its own storage.path is elsewhere. One place decides, so a
    // commit, an event and a surface agree on whose record a path is.
    if (rest.endsWith("/" + entry) && rest.indexOf("/") === rest.length - entry.length - 1)
      return { collection: d.name, id: rest.slice(0, -(entry.length + 1)) }
    return placedChildAt(descriptors, d.name, rest)
  }
  // for a row collection the id of the FILE, its container: the rows in it are read by the caller
  const id = recordIdOf(d, rest)
  return id === null ? null : { collection: d.name, id }
}

/**
 * A record kept in the format its collection no longer says — the half of a format change `relocate`
 * leaves for `dt commit` to publish (the files it removed, or wrote, in the other format): its
 * collection, its id (a row file's: its container), and whether it is a row file.
 */
export function driftedRecord(
  descriptors: Descriptors,
  relPath: string
): { collection: string; id: string; rows: boolean } | null {
  for (const d of descriptors.values()) {
    const { path: base, suffix, format, shape, runtime } = storageOf(d)
    if (runtime || shape === "folder" || format === "binary" || !relPath.startsWith(base + "/")) continue
    const m = new RegExp(`^(.+)\\.${escapeRe(suffix)}\\.(md|yaml|json|csv)$`).exec(relPath.slice(base.length + 1))
    if (m && (m[2] === "csv") !== (format === "csv")) return { collection: d.name, id: m[1], rows: m[2] === "csv" }
  }
  return null
}

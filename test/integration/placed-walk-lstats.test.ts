// Tier 2 — what a cold walk of a placed collection asks of the file system, per parent folder.
//
// Every collection placed under one parent asks every parent folder whether its subfolder is there and
// reached through real directories (symlinkBelow). On a large sample workspace (408 collections, ~30
// parent folders) that was 273 ms of a 600 ms count of every collection, nearly all of it lstat calls on
// parent folders the listing already knew were real, and on subfolders that were not there.
//
// Counted, not timed: a counter round `lstatSync` sees the walk's enquiries.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace } from "../helpers/ws.ts"
import { Store } from "../../src/store/Store.ts"

const GROUPS: Record<string, any> = {
  ids: { from: "{{ name | slug }}" },
  storage: { shape: "folder", entry: "group.md", suffix: "group", format: "md" },
  fields: { name: { type: "string", required: true } },
}
const NOTES: Record<string, any> = {
  ids: { from: "{{ name | slug }}" },
  storage: { suffix: "note", under: { parent: "group", subfolder: "notes" } },
  fields: { name: { type: "string", required: true }, group: { type: "groups" } },
}

/** lstat calls under the workspace's data folder while `fn` runs. */
function lstats(root: string, fn: () => void): number {
  const target = fs as { lstatSync: typeof fs.lstatSync }
  const real = target.lstatSync
  const data = path.join(root, "data")
  let n = 0
  target.lstatSync = ((p: fs.PathLike, ...rest: unknown[]) => {
    if (String(p).startsWith(data)) n++
    return (real as (...a: unknown[]) => unknown)(p, ...rest)
  }) as typeof fs.lstatSync
  try {
    fn()
  } finally {
    target.lstatSync = real
  }
  return n
}

test("a cold walk of a placed collection asks only the parents that hold its subfolder, below their own real folder", () => {
  const ws = workspace({ collections: { groups: GROUPS, notes: NOTES } })
  for (let g = 0; g < 12; g++) ws.store.add("groups", { name: `Group ${g}` })
  ws.store.add("notes", { name: "One", group: "groups/group-2" })
  ws.store.add("notes", { name: "Two", group: "groups/group-7" })
  const fresh = new Store(ws.ws)
  let size = 0
  const n = lstats(ws.root, () => (size = fresh.ids("notes").size))
  assert.equal(size, 2)
  // two roots there, one subfolder segment each, plus each record file the walk lstats; before, every one of the
  // twelve parent folders was lstat'ed, and its missing subfolder after it
  assert.ok(n <= 4, `${n} lstat calls for 2 records in 2 of 12 parent folders`)
})

test("a subfolder reached through a symlink is still not read", () => {
  const ws = workspace({ collections: { groups: GROUPS, notes: NOTES } })
  ws.store.add("groups", { name: "Real" })
  ws.store.add("groups", { name: "Linked" })
  ws.store.add("notes", { name: "Kept", group: "groups/real" })
  const elsewhere = path.join(ws.root, "elsewhere")
  fs.mkdirSync(elsewhere)
  fs.writeFileSync(path.join(elsewhere, "stray.note.md"), "---\nname: stray\ngroup: groups/linked\n---\n")
  fs.symlinkSync(elsewhere, path.join(ws.root, "data", "groups", "linked", "notes"))
  const fresh = new Store(ws.ws)
  assert.deepEqual([...fresh.ids("notes").keys()], ["kept"])
})

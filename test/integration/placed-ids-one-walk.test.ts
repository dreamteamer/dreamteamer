// Tier 2 — the id memo of PLACED collections, and what a warm read of many of them costs.
//
// A placed collection (`storage.under`) keys its memo on the mtime of every directory under its roots
// (lib/idsKey.ts, R4), and `ids()` builds that key on every call, hit or miss. Collections placed under
// one parent all share that parent's root: a workspace that places many of them under its projects
// walked the same tree once per collection per call. Measured on a large sample workspace: one nav read
// (several ids() per collection, 367 placed collections, 582 directories) made 918,656 directory reads
// and took about 20 s; before the collections were placed it made 785 and took under 1 s.
//
// Counted, not timed (store-index.test.ts says why): a counter round `readdirSync` sees the store's walks.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace } from "../helpers/ws.ts"

const KINDS = ["notes", "risks", "costs", "steps", "files", "links"]
const GROUPS: Record<string, any> = {
  ids: { from: "{{ name | slug }}" },
  storage: { shape: "folder", entry: "group.md", suffix: "group", format: "md" },
  fields: { name: { type: "string", required: true } },
}
const child = (kind: string): Record<string, any> => ({
  ids: { from: "{{ name | slug }}" },
  storage: { suffix: kind.slice(0, -1), under: { parent: "group", subfolder: kind } },
  fields: { name: { type: "string", required: true }, group: { type: "groups" } },
})

function placedWorkspace() {
  const ws = workspace({ collections: { groups: GROUPS, ...Object.fromEntries(KINDS.map(k => [k, child(k)])) } })
  for (let g = 0; g < 8; g++) {
    ws.store.add("groups", { name: `Group ${g}` })
    for (const k of KINDS) ws.store.add(k, { name: `${k} ${g}`, group: `groups/group-${g}` })
  }
  return ws
}

/** Directory reads under the workspace's data folder while `fn` runs. */
function reads(root: string, fn: () => void): number {
  const real = fs.readdirSync
  const data = path.join(root, "data")
  let n = 0
  fs.readdirSync = ((p: fs.PathLike, ...rest: unknown[]) => {
    if (String(p).startsWith(data)) n++
    return (real as (...a: unknown[]) => unknown)(p, ...rest)
  }) as typeof fs.readdirSync
  try {
    fn()
  } finally {
    fs.readdirSync = real
  }
  return n
}

test("in one read batch, warm ids() of many collections placed under one parent walk the shared tree once, not once a call", () => {
  const ws = placedWorkspace()
  for (const k of KINDS) ws.store.ids(k) // warm every memo
  const dirs = fs.readdirSync(path.join(ws.root, "data", "groups"), { recursive: true }).length
  const n = reads(ws.root, () =>
    ws.store.sharedWalks(() => {
      for (let round = 0; round < 3; round++) for (const k of KINDS) ws.store.ids(k)
    })
  )
  // one walk of the parent's tree (and the fallback roots) serves every placed collection in the batch;
  // before, each of the 18 calls walked it again
  assert.ok(n <= dirs + 2 * KINDS.length, `${n} directory reads for 18 warm ids() calls over a tree of ${dirs} entries`)
})

test("a record another writer adds is seen by the next read batch", () => {
  const ws = placedWorkspace()
  assert.equal(
    ws.store.sharedWalks(() => ws.store.ids("notes").size),
    8
  )
  // another writer: a file dropped three levels down, no root's own mtime touched
  const dir = path.join(ws.root, "data", "groups", "group-3", "notes")
  fs.writeFileSync(path.join(dir, "extra.note.md"), "---\nname: extra\ngroup: groups/group-3\n---\n")
  assert.equal(
    ws.store.sharedWalks(() => ws.store.ids("notes").size),
    9,
    "the next batch walks again and finds it"
  )
  assert.equal(ws.store.ids("notes").size, 9, "and so does a call outside any batch")
})

test("this process's own write is seen at once, inside the same batch", () => {
  const ws = placedWorkspace()
  ws.store.sharedWalks(() => {
    assert.equal(ws.store.ids("risks").size, 8)
    ws.store.add("risks", { name: "late one", group: "groups/group-1" })
    assert.equal(ws.store.ids("risks").size, 9)
    assert.equal(ws.store.ids("notes").size, 8, "a neighbour's memo is untouched by the write")
  })
})

test("outside a batch nothing changes: every call walks the tree, as before", () => {
  const ws = placedWorkspace()
  for (const k of KINDS) ws.store.ids(k)
  const once = reads(ws.root, () => ws.store.ids("notes"))
  const twice = reads(ws.root, () => {
    ws.store.ids("notes")
    ws.store.ids("notes")
  })
  assert.equal(twice, 2 * once)
})

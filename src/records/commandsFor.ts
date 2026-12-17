import { matchesFilter } from "./lib/matchesFilter.ts"
import { recordResolver } from "./lib/recordResolver.ts"
import type { Store } from "../store/Store.ts"
import { slash } from "../record/namespace.ts"
import type { CommandRow } from "../types.ts"

/**
 * every command bound to `collection`, evaluated over `ids` (possibly empty).
 * scope=collection bindings need no record — always runnable. The invocation is the bare command
 * when the command is bound to this collection alone, and carries the collection name only when it
 * is bound to several (so that command knows where to write).
 * scope=record bindings get a per-id state:
 *   done            done_when passes (the command's post-condition already holds)
 *   available       available_when passes (or there is none) and done_when doesn't
 *   not-applicable  available_when fails (or the record doesn't resolve)
 * `invocation` covers the ELIGIBLE ids only, space-separated — a deliberate contract:
 * the UI shows it verbatim in an editable textarea, so nothing is silently dropped.
 */
export function commandsFor(
  store: Store,
  collection: string,
  ids: string[] = []
): { collection: string; ids: string[]; commands: CommandRow[] } {
  store.descriptor(collection) // unknown collection throws here, not deep inside a filter walk
  const resolve = recordResolver(store)
  const commands = new Map()
  for (const { id, fields } of store.readAll("commands")) commands.set(`commands/${id}`, fields)
  // the collections each command is bound to, in either scope: one name says nothing, several need saying
  const boundTo = new Map<string, Set<string>>()
  for (const { fields: b } of store.readAll("command-bindings")) {
    const key = b.command as string
    if (!boundTo.has(key)) boundTo.set(key, new Set())
    boundTo.get(key)!.add(b.collection as string)
  }
  const rows: CommandRow[] = []
  const orderOf = new Map<string, number>()
  for (const { id: bindingId, fields: b } of store.readAll("command-bindings")) {
    if (b.collection !== `collections/${collection}`) continue
    const cmd = commands.get(b.command)
    if (!cmd) continue // compile rejects dangling binding refs; stay safe on a stale runtime
    // the core `commands` and `command-bindings` collections' schemas make these strings
    const row = {
      binding: `command-bindings/${bindingId}`,
      command: b.command as string,
      name: cmd.name as string,
      description: (b.description ?? cmd.description ?? "") as string,
      "argument-hint": (cmd["argument-hint"] ?? null) as string | null,
      scope: (b.scope ?? "record") as string,
    }
    if (typeof b.order === "number") orderOf.set(row.binding, b.order)
    if (row.scope === "collection") {
      const several = (boundTo.get(row.command)?.size ?? 0) > 1
      rows.push({ ...row, invocation: several ? `${slash(cmd.name)} ${collection}` : slash(cmd.name) })
      continue
    }
    const states: CommandRow["states"] = {}
    for (const id of ids) {
      const record = resolve(`${collection}/${id}`)
      let state: "available" | "done" | "not-applicable" = "not-applicable"
      if (record) {
        if (b.done_when && matchesFilter(record, b.done_when, resolve)) state = "done"
        else if (!b.available_when || matchesFilter(record, b.available_when, resolve)) state = "available"
      }
      states[id] = state
    }
    const eligible = ids.filter(id => states[id] === "available")
    rows.push({
      ...row,
      states,
      eligible,
      done: ids.filter(id => states[id] === "done"),
      invocation: eligible.length ? `${slash(cmd.name)} ${eligible.map(id => `${collection}/${id}`).join(" ")}` : null,
    })
  }
  // A binding's `order` places it, lowest first: the steps of a chain read in the order they are taken, whatever
  // their names or scopes. The bindings with no order follow, as before: record commands first (the headline on a
  // record page), then collection commands; name-sorted within.
  const byRule = (a: CommandRow, b: CommandRow) =>
    a.scope === b.scope ? a.name.localeCompare(b.name) : a.scope === "collection" ? 1 : -1
  rows.sort((a, b) => {
    const [x, y] = [orderOf.get(a.binding), orderOf.get(b.binding)]
    if (x === undefined && y === undefined) return byRule(a, b)
    if (x === undefined) return 1
    if (y === undefined) return -1
    return x - y || byRule(a, b)
  })
  return { collection, ids, commands: rows }
}

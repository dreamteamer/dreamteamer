import type { SetupContext } from "../../types.ts"
import { usage } from "../setup.ts"
import type { DrivenUnit, ItemWait } from "../types.ts"
import type { Item } from "./types.ts"

/** An item as `--item` names it: its id, with or without the `env/` of its ref. */
const names = (i: Item, n: string): boolean => n === i.id || n === `env/${i.id}`
/** The actions an item owns in its unit's plan: the engine's `item:<id>` entry and the unit action it names. */
const actionsOf = (i: Item): string[] => [`item:${i.id}`, ...(i.fields.action ? [i.fields.action] : [])]

/** What `dt setup <unit> --item <name>…` may run in that unit (ESI D9). */
export interface ItemScope {
  /** the actions offered: the named items' and their same-unit dependencies' */
  only: Set<string>
  /** an action in scope held back, with why */
  held: Map<string, string>
  /** a named item that waits on an item of another unit */
  waits: ItemWait[]
  /** the `.env` keys of the items out of scope: never asked for */
  outside: Set<string>
}

/**
 * The scope of `--item`: each named item with the items of the same unit it depends on, each applied
 * with its own consent. A dependency in another unit is never applied here: it is reported with its
 * state there and its command, and the item that needs it stays pending until it reads ready.
 */
export function itemScope(
  unit: DrivenUnit,
  asked: string[],
  all: DrivenUnit[],
  ctxFor: (u: DrivenUnit) => SetupContext
): ItemScope {
  const items = unit.items ?? []
  const unknown = asked.filter(n => !items.some(i => names(i, n)))
  if (unknown.length) {
    // a name another unit has is said so, with the command that runs it there
    const elsewhere = unknown.flatMap(n =>
      all
        .filter(u => u !== unit)
        .flatMap(u => (u.items ?? []).filter(i => names(i, n)).map(i => [n, u.id, i.id]))
        .map(([n, u, name]) => `; ${n} is an item of unit ${u}: dt setup ${u} --item ${name}`)
    )
    throw usage(
      `unit ${unit.id} has no item ${unknown.join(", ")} — its items: ${items.map(i => i.id).join(", ") || "(none)"}${elsewhere.join("")}`
    )
  }
  // the unit that performs an item another unit's item depends on: its state there and its command
  const performer = (id: string): DrivenUnit | undefined => {
    const holders = all.filter(u => u.items?.some(x => x.id === id))
    return holders.find(u => u.items.find(x => x.id === id).unit === u.id) ?? holders[0]
  }
  const scope = new Set<Item>()
  const waits: ItemWait[] = []
  const visit = (i: Item): boolean => {
    if (scope.has(i)) return !waits.some(w => w.item === i.id)
    scope.add(i)
    let free = true
    for (const ref of i.fields.depends_on ?? []) {
      const id = ref.replace(/^env\//, "")
      const same = items.find(x => x.id === id)
      if (same) {
        free = visit(same) && free
        continue
      }
      const u = performer(id)
      if (!u) continue
      const state = u.itemStates?.(ctxFor(u)).find(x => x.item.id === id)?.ev.state ?? "declared"
      if (state === "ready" || state === "not-needed-here") continue
      waits.push({ item: i.id, dep: `env/${id}`, state, run: `dt setup ${u.id} --item ${id}` })
      free = false
    }
    // an item whose dependency waits waits too
    if (!free && !waits.some(w => w.item === i.id)) waits.push({ ...waits.at(-1), item: i.id })
    return free
  }
  for (const n of asked) visit(items.find(i => names(i, n)))
  const held = new Map<string, string>()
  for (const w of waits)
    for (const a of actionsOf(items.find(x => x.id === w.item))) held.set(a, `waits on ${w.dep} (${w.state})`)
  return {
    only: new Set([...scope].flatMap(actionsOf).filter(a => !held.has(a))),
    held,
    waits,
    outside: new Set(items.filter(i => !scope.has(i) && i.fields.env).map(i => i.fields.env)),
  }
}

import type { SetupContext } from "../../types.ts"
import { usage } from "../setup.ts"
import type { DrivenUnit, ItemWait } from "../types.ts"
import type { Item } from "./types.ts"

const nameOf = (i: Item): string => i.id.split("/").pop()
/** The actions an item owns in its unit's plan: the engine's `item:<name>` entry and the unit action it names. */
const actionsOf = (i: Item): string[] => [`item:${nameOf(i)}`, ...(i.fields.action ? [i.fields.action] : [])]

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
  names: string[],
  all: DrivenUnit[],
  ctxFor: (u: DrivenUnit) => SetupContext
): ItemScope {
  const items = unit.items ?? []
  const unknown = names.filter(n => !items.some(i => nameOf(i) === n || i.id === n))
  if (unknown.length) {
    // a name another unit has is said so, with the command that runs it there
    const elsewhere = unknown.flatMap(n =>
      all
        .filter(u => u !== unit)
        .flatMap(u => (u.items ?? []).filter(i => nameOf(i) === n || i.id === n).map(i => [n, u.id, nameOf(i)]))
        .map(([n, u, name]) => `; ${n} is an item of unit ${u}: dt setup ${u} --item ${name}`)
    )
    throw usage(
      `unit ${unit.id} has no item ${unknown.join(", ")} — its items: ${items.map(nameOf).join(", ") || "(none)"}${elsewhere.join("")}`
    )
  }
  const owner = new Map(all.flatMap(u => (u.items ?? []).map(i => [i.id, u] as const)))
  const scope = new Set<Item>()
  const waits: ItemWait[] = []
  const visit = (i: Item): boolean => {
    if (scope.has(i)) return !waits.some(w => w.item === i.id)
    scope.add(i)
    let free = true
    for (const ref of i.fields.depends_on ?? []) {
      const id = ref.replace(/^env-setup-items\//, "")
      const u = owner.get(id)
      const dep = u?.items.find(x => x.id === id)
      if (!dep) continue
      if (u === unit) free = visit(dep) && free
      else {
        const state = u.itemStates?.(ctxFor(u)).find(x => x.item.id === id)?.ev.state ?? "declared"
        if (state === "ready" || state === "not-needed-here") continue
        waits.push({ item: i.id, dep: `env-setup-items/${id}`, state, run: `dt setup ${u.id} --item ${nameOf(dep)}` })
        free = false
      }
    }
    // an item whose dependency waits waits too
    if (!free && !waits.some(w => w.item === i.id)) waits.push({ ...waits.at(-1), item: i.id })
    return free
  }
  for (const n of names) visit(items.find(i => nameOf(i) === n || i.id === n))
  const held = new Map<string, string>()
  for (const w of waits)
    for (const a of actionsOf(owner.get(w.item).items.find(x => x.id === w.item)))
      held.set(a, `waits on ${w.dep} (${w.state})`)
  return {
    only: new Set([...scope].flatMap(actionsOf).filter(a => !held.has(a))),
    held,
    waits,
    outside: new Set(items.filter(i => !scope.has(i) && i.fields.env).map(i => i.fields.env)),
  }
}

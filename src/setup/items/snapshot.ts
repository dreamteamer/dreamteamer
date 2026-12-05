import type { Store } from "../../store/Store.ts"
import type { Fields, Workspace } from "../../types.ts"
import { receiptDir, unitEnv } from "../setup.ts"
import { unitEnvFor } from "../unitEnvFor.ts"
import { units } from "../units.ts"
import type { Evaluation, Item } from "./types.ts"

/** Every setup item's computed fields on this machine, at one moment. */
export interface ItemSnapshot {
  takenAt: string
  items: Map<string, { item: Item; ev: Evaluation }>
}

/**
 * Each unit's inspect once and the probes once (ESI D3, D5): local, synchronous, nothing written. The
 * one source of an item's state for every reader — dt get, dt list, dt next and `setupStatus`.
 */
export function snapshot(ws: Workspace, processEnv: NodeJS.ProcessEnv = process.env): ItemSnapshot {
  const env = unitEnv(ws, processEnv)
  const items = new Map<string, { item: Item; ev: Evaluation }>()
  for (const u of units(ws))
    for (const x of u.itemStates?.({
      root: ws.root,
      ws,
      dt: null,
      env: unitEnvFor(u, env).env,
      tty: false,
      receiptDir: receiptDir(ws, u.id),
    }) ?? [])
      if (!items.has(x.item.id)) items.set(x.item.id, x) // a record several units fold reads one state
  return { takenAt: new Date().toISOString(), items }
}

/** An item's virtual fields, as a read shows them: never stored. */
export const virtualFields = ({ ev }: { item: Item; ev: Evaluation }): Fields => ({
  state: ev.state,
  detail: ev.detail,
  verified: ev.verified,
  next: ev.next,
})

/**
 * Install the reader of `env`'s virtual fields on a store: one snapshot, taken at the first
 * read that asks and kept for the store's life. A read that does not ask, and every other collection,
 * is untouched.
 */
export function withComputed(store: Store, ws: Workspace): void {
  let snap: ItemSnapshot | null = null
  store.computed = (collection, id, fields) => {
    if (collection !== "env") return fields
    snap ??= snapshot(ws)
    const x = snap.items.get(id)
    return x ? { ...fields, ...virtualFields(x) } : fields
  }
}

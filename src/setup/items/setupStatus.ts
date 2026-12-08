import type { Workspace } from "../../types.ts"
import { statusLines } from "../statusLines.ts"
import type { StatusLine } from "../types.ts"
import { instructionOf } from "./assemble.ts"
import { snapshot } from "./snapshot.ts"
import { sourceOf } from "./envStatus.ts"
import type { EnvRowSource } from "./envStatus.ts"
import { layeredEnv } from "../../workspace/layeredEnv.ts"

/** One setup item as `setupStatus` gives it to a caller (the desktop app, an extension). */
export interface SetupStatusItem {
  id: string
  /** every package that declares it, in module order */
  modules: string[]
  /** the unit of each package in modules, in the same order */
  units: string[]
  /** the unit that performs it — what `/setup:run` passes to `dt setup <unit> --item <id>` */
  unit: string | null
  kind: string | null
  needed: string
  performer: string
  state: string
  detail: string
  evidence: { at: string } | null
  download: Record<string, unknown> | null
  /** the owner's step the engine renders for a permission, or the item's own instructions */
  instruction: string | null
  /** the item's env key; null for a tool, cache or permission item */
  env: string | null
  /** the layer the key is read from, as `dt env` shows it; null for a keyless item */
  source: EnvRowSource
  hides: ("workspace" | "user")[]
}

/**
 * `dt status`'s setup lines and every setup item's state, read the way `dt list env`
 * reads them — the same snapshot and evaluation, never the status rows. Local and read-only: no
 * network, no file written.
 */
export function setupStatus(ws: Workspace): { lines: StatusLine[]; items: SetupStatusItem[]; takenAt: string } {
  const snap = snapshot(ws)
  const values = layeredEnv(ws)
  const items = [...snap.items.values()].map(({ item, ev }) => {
    const f = item.fields
    const env = typeof f.env === "string" && (f.kind === "env-var" || f.kind === "path") ? f.env : null
    return {
      id: item.id,
      modules: item.modules,
      units: item.units,
      unit: item.unit ?? null,
      kind: f.kind ?? null,
      needed: f.needed ?? "required",
      performer: f.performer ?? (f.kind === "permission" ? "owner" : "engine"),
      state: ev.state,
      detail: ev.detail,
      evidence: ev.verified ? { at: ev.verified } : null,
      download: f.download ?? null,
      instruction: f.kind === "permission" ? instructionOf(f) : (f.instructions ?? null),
      env,
      ...(env ? sourceOf(values.get(env), item, ev) : { source: null, hides: [] }),
    }
  })
  return { lines: statusLines(ws), items, takenAt: snap.takenAt }
}

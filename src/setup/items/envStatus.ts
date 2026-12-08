import type { Workspace } from "../../types.ts"
import { layeredEnv } from "../../workspace/layeredEnv.ts"
import type { LayeredValue } from "../../workspace/layeredEnv.ts"
import { userEnvPath } from "../../workspace/userEnvPath.ts"
import { targetLayer } from "../lib/env-write.ts"
import { manifestKeys } from "../lib/manifestKeys.ts"
import type { ManifestKey } from "../lib/manifestKeys.ts"
import { envDeclarations, isSecret, isSecretPath, moduleManifests } from "../lib/secretKeys.ts"
import { snapshot } from "./snapshot.ts"
import type { ItemSnapshot } from "./snapshot.ts"
import type { Evaluation, Item } from "./types.ts"

/** The block the workspace's own `dreamteamer.env` / `vars` keys are listed under: no package is named so. */
export const WORKSPACE_BLOCK = "this workspace"

export type EnvRowSource = "shell" | "workspace" | "user" | "default" | null

/** One key a module needs, as `dt env`, its `--json` and the app read it: never a value, a length or a hash. */
export interface EnvRow {
  module: string
  key: string
  needed: "required" | "optional"
  state: string
  source: EnvRowSource
  hides: ("workspace" | "user")[]
  /** the other modules that need the key: its env record's `modules`, plus any package.json names of it */
  also: string[]
  secret: boolean
  secretPath: boolean
  scope: "user" | "workspace"
  /** where a write with no flag lands (the target rule) */
  target: "user" | "workspace"
  input?: "string" | "path" | "rows" | "secret-path"
  values?: string[]
  example?: string
  /** the env record that declares the key, as its ref `env/<id>` (ENV D28) */
  item?: string
  /** a rows key's row count */
  rows?: number
}

export interface EnvStatus {
  userFile: string
  rows: EnvRow[]
  takenAt: string
}

const ENV_KINDS = new Set(["env-var", "path"])

/**
 * A key's source as every reader shows it: its layer, or `default` for an unset optional item that falls
 * back to its default (the probe reads it ready). `setupStatus` reads the same, so the two agree.
 */
export function sourceOf(
  lv: LayeredValue | undefined,
  item: Item | undefined,
  ev?: Evaluation
): { source: EnvRowSource; hides: ("workspace" | "user")[] } {
  if (lv) return { source: lv.source, hides: lv.hides }
  const f = item?.fields
  const falls = f?.needed === "optional" && f.default !== undefined && (!ev || ev.state === "ready")
  return { source: falls ? "default" : null, hides: [] }
}

const rowCount = (value: string | undefined): number =>
  value === undefined ? 0 : value.split("\n").filter(r => r.trim() !== "").length

/** Each installed module's own manifest keys, by package name, the workspace's own last. */
function manifests(ws: Workspace): Map<string, ManifestKey[]> {
  const keysOf = (dt?: Record<string, unknown>) => [...manifestKeys(dt?.env), ...manifestKeys(dt?.vars)]
  const out = new Map(moduleManifests(ws).map(m => [m.name, keysOf(m.dreamteamer)]))
  out.set(WORKSPACE_BLOCK, keysOf(ws.pkg.dreamteamer as Record<string, unknown> | undefined))
  return out
}

/**
 * Every key each installed module needs, with its state and source (cr-dt-012, ENV D7, D14, D15): one
 * block per module with env-var or path items or `dreamteamer.env` / `vars` keys, plus the workspace's
 * own. A module's block lists every `env` record whose `modules` names it, plus its package.json keys; a
 * key several modules need is one record, listed under each (cr-dt-011's collection `env`, ENV D30). A
 * record's state is its one computed state from the setup snapshot, the word `dt list env` prints; a
 * `package.json`-only key reads `set` or `missing`. No network call, no file written, and no value, length
 * or hash in a row.
 */
export function envStatus(
  ws: Workspace,
  {
    module,
    processEnv = process.env,
    snap,
  }: { module?: string; processEnv?: NodeJS.ProcessEnv; snap?: ItemSnapshot } = {}
): EnvStatus {
  const taken = snap ?? snapshot(ws, processEnv)
  const values = layeredEnv(ws, processEnv)
  const decls = envDeclarations(ws)
  type Need = { key: string; item?: { item: Item; ev: Evaluation }; entry?: ManifestKey }
  const blocks = new Map<string, Need[]>()
  const add = (m: string, need: Need): void => {
    const list = blocks.get(m) ?? blocks.set(m, []).get(m)
    const had = list.find(x => x.key === need.key)
    if (!had) list.push(need)
    else Object.assign(had, need.item ? { item: need.item } : {}, need.entry ? { entry: need.entry } : {})
  }
  // a key's env record is listed under every module its `modules` names, and its one state is read in
  // every block that lists the key
  const itemOf = new Map<string, { item: Item; ev: Evaluation }>()
  for (const x of taken.items.values()) {
    const f = x.item.fields
    if (typeof f.env !== "string" || !ENV_KINDS.has(f.kind ?? "")) continue
    for (const m of x.item.modules) add(m, { key: f.env, item: x })
    if (!itemOf.has(f.env)) itemOf.set(f.env, x)
  }
  for (const [m, entries] of manifests(ws)) for (const e of entries) add(m, { key: e.name, entry: e })
  const order = [...blocks.keys()].filter(m => m !== WORKSPACE_BLOCK).sort()
  if (blocks.has(WORKSPACE_BLOCK)) order.push(WORKSPACE_BLOCK)
  const holders = new Map<string, string[]>()
  for (const m of order)
    for (const k of blocks.get(m)) (holders.get(k.key) ?? holders.set(k.key, []).get(k.key)).push(m)
  const rows: EnvRow[] = []
  for (const m of order) {
    if (module && m !== module && m.replace(/^@[^/]+\//, "") !== module) continue
    for (const need of blocks.get(m)) {
      const { key, entry } = need
      const item = need.item ?? itemOf.get(key)
      const d = decls.get(key) ?? []
      const f = item?.item.fields
      const lv = values.get(key)
      const input = (f ? (f.input ?? (f.kind === "path" ? "path" : "string")) : entry?.input) as EnvRow["input"]
      const { source, hides } = sourceOf(lv, item?.item, item?.ev)
      rows.push({
        module: m,
        key,
        needed: f?.needed === "optional" ? "optional" : "required",
        state: item ? item.ev.state : lv ? "set" : "missing",
        source,
        hides,
        also: holders.get(key).filter(o => o !== m),
        secret: isSecret(key, d),
        secretPath: isSecretPath(key, d),
        scope: d.some(x => x.scope === "workspace") ? "workspace" : "user",
        target: targetLayer(ws, key, d),
        ...(input ? { input } : {}),
        ...(f?.values ? { values: f.values } : {}),
        ...(entry?.example !== undefined ? { example: entry.example } : {}),
        ...(item ? { item: `env/${item.item.id}` } : {}),
        ...(input === "rows" ? { rows: rowCount(lv?.value) } : {}),
      })
    }
  }
  return { userFile: userEnvPath(), rows, takenAt: taken.takenAt }
}

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { SetupAction, SetupCheck, SetupContext, SetupInput, Workspace } from "../../types.ts"
import { load } from "../../lib/yaml.ts"
import { walk } from "../../lib/walk.ts"
import { RUNTIME_DIR } from "../../runtime/consts.ts"
import { discoverModules } from "../../workspace/discoverModules.ts"
import { safeInspect } from "../safeInspect.ts"
import type { DrivenUnit } from "../types.ts"
import { asCheck, evaluate } from "./evaluate.ts"
import { probe, probed } from "./probe.ts"
import type { Evaluation, Item, ItemFields, Platform } from "./types.ts"

const shortId = (name: string): string => name.replace(/^@[^/]+\//, "")

/** Every compiled setup item, with the package that ships it (by the module id its id starts with). */
export function readItems(ws: Workspace): Item[] {
  const dir = path.join(ws.root, RUNTIME_DIR, "env-setup-items")
  if (!fs.existsSync(dir)) return []
  const names = new Map(discoverModules(ws.root, ws.pkg).modules.map(m => [shortId(m.name), m.name]))
  return [...walk(dir)]
    .filter(f => f.endsWith(".env-setup-item.yaml"))
    .sort()
    .map(f => {
      const id = path
        .relative(dir, f)
        .split(path.sep)
        .join("/")
        .replace(/\.env-setup-item\.yaml$/, "")
      const module = id.split("/")[0]
      return { id, module: names.get(module) ?? module, fields: load<ItemFields>(fs.readFileSync(f, "utf8")) ?? {} }
    })
}

export const platformOf = (ws: Workspace): Platform => ({
  os: process.platform,
  arch: process.arch,
  root: ws.root,
  home: os.homedir(),
})

/** The owner's act, as the engine renders it from `grant` and `grants_to` — never performed. */
export function instructionOf(f: ItemFields): string {
  const grant =
    f.grant === "full-disk-access"
      ? `System Settings › Privacy & Security › Full Disk Access: switch on ${f.grants_to}, and no other program. After a rebuild or re-sign, switch it off and on.`
      : `grant ${f.grant} to ${f.grants_to}, and to no other program`
  return f.instructions ? `${grant} ${f.instructions}` : grant
}

/** The `.env` write an item asks the engine for: an env-var or path the engine performs. */
const engineKey = (f: ItemFields): string | null =>
  (f.kind === "env-var" || f.kind === "path") && typeof f.env === "string" && (f.performer ?? "engine") === "engine"
    ? f.env
    : null

/** Each item's computed fields, from its unit's checks and the probes, with its row for the unit's fold. */
export function evaluateItems(
  items: Item[],
  checks: SetupCheck[],
  env: Record<string, string | undefined>,
  platform: Platform
): { item: Item; ev: Evaluation; row: SetupCheck | null }[] {
  const probes = new Map(items.filter(probed).map(i => [i.id, probe(i, env, platform)]))
  return items.map(item => {
    const ev = evaluate(item, checks, probes, platform)
    // a named check the unit reports is already its row: one requirement, one row
    const shown = item.fields.check !== undefined && checks.some(c => c.id === item.fields.check)
    return { item, ev, row: shown ? null : asCheck(item, ev) }
  })
}

/**
 * The units `dt status`, `dt doctor` and `dt setup` drive, with their items merged in (ESI D1, D8, D9):
 * each item joins its unit — named, the package's one unit, or for a package with no unit the one the
 * engine synthesizes under the package's short name (or the id its items name). An item adds its row to
 * the unit's inspect, its input and `.env` write when the engine performs it, its download facts to the
 * action it names, and, for a permission, an entry no flag can run. A unit with no items is unchanged.
 */
export function assemble(ws: Workspace, base: DrivenUnit[]): DrivenUnit[] {
  const items = readItems(ws)
  if (!items.length) return base
  const byPackage = new Map<string, DrivenUnit[]>()
  for (const u of base) (byPackage.get(u.module) ?? byPackage.set(u.module, []).get(u.module)).push(u)
  // a package with no unit gets one, for all its items: the id one of them names, else its short name
  const named = new Map<string, string>()
  for (const i of items) if (i.fields.unit !== undefined && !named.has(i.module)) named.set(i.module, i.fields.unit)
  const synthesized = new Map<string, DrivenUnit>()
  for (const item of items) {
    const own = byPackage.get(item.module) ?? []
    item.unit = own.length
      ? (item.fields.unit ?? (own.length === 1 ? own[0].id : undefined))
      : (named.get(item.module) ?? shortId(item.module))
    if (own.length || synthesized.has(item.module)) continue
    const dir = discoverModules(ws.root, ws.pkg).modules.find(m => m.name === item.module)?.root
    synthesized.set(item.module, {
      id: item.unit,
      version: 1,
      module: item.module,
      dir,
      declared: new Set(),
      inputs: [],
      inspect: () => ({ checks: [] }),
      plan: () => ({}),
    })
  }
  return [...base, ...synthesized.values()].map(u => {
    const mine = items.filter(i => i.module === u.module && i.unit === u.id)
    return mine.length ? withItems(ws, u, mine) : u
  })
}

function withItems(ws: Workspace, u: DrivenUnit, items: Item[]): DrivenUnit {
  const platform = platformOf(ws)
  const keyed = items.filter(i => engineKey(i.fields))
  const inputs: SetupInput[] = keyed.map(({ fields: f }) => ({
    id: f.env,
    kind: (f.input ?? (f.kind === "path" ? "path" : "string")) as SetupInput["kind"],
    env: f.env,
    required: f.needed !== "optional",
    title: f.name ?? f.env,
  }))
  const evaluated = (ctx: SetupContext) => {
    const checks = safeInspect(u, ctx)
    return { checks, items: evaluateItems(items, checks, ctx.env, platform) }
  }
  return {
    ...u,
    items,
    itemStates: ctx => evaluated(ctx).items,
    declared: new Set([...u.declared, ...keyed.map(i => i.fields.env)]),
    inputs: [...u.inputs, ...inputs],
    inspect: ctx => {
      const e = evaluated(ctx)
      return { checks: [...e.checks, ...e.items.flatMap(x => (x.row ? [x.row] : []))] }
    },
    plan: async (ctx, given) => {
      const planned = (await u.plan(ctx, given)) ?? {}
      const actions: SetupAction[] = (planned.actions ?? []).map(a => {
        const named = items.find(i => i.fields.action === a.id && i.fields.download)
        return named ? { ...a, download: named.fields.download } : a
      })
      for (const { fields: f, id } of keyed)
        if (given[f.env] !== undefined || f.needed !== "optional")
          actions.push({
            id: `item:${id.split("/").pop()}`,
            title: `write ${f.env} into .env`,
            env: { [f.env]: given[f.env] },
          })
      for (const { item, ev } of evaluated(ctx).items)
        if (item.fields.kind === "permission" && ev.state !== "ready" && ev.state !== "not-needed-here")
          actions.push({
            id: `item:${item.id.split("/").pop()}`,
            title: item.fields.name,
            state: "owner",
            reason: instructionOf(item.fields),
          })
      return { ...planned, actions }
    },
  }
}

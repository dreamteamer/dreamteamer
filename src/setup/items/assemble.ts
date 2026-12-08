import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { SetupAction, SetupCheck, SetupContext, SetupInput, Workspace } from "../../types.ts"
import { load } from "../../lib/yaml.ts"
import { RUNTIME_DIR } from "../../runtime/consts.ts"
import { discoverModules } from "../../workspace/discoverModules.ts"
import { safeInspect } from "../safeInspect.ts"
import { receiptDir } from "../setup.ts"
import type { DrivenUnit } from "../types.ts"
import { asCheck, evaluate, namedChecks } from "./evaluate.ts"
import { probe, probed } from "./probe.ts"
import type { Evaluation, Item, ItemFields, Platform } from "./types.ts"

/** Every compiled `env` record: one per id, built by compile from every module that declares it. */
export function readItems(ws: Workspace): Item[] {
  const dir = path.join(ws.root, RUNTIME_DIR, "env-items")
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter(f => f.endsWith(".item.yaml"))
    .sort()
    .map(f => {
      const fields = load<ItemFields>(fs.readFileSync(path.join(dir, f), "utf8")) ?? {}
      const list = (k: string): string[] => (Array.isArray(fields[k]) ? (fields[k] as string[]) : [])
      return {
        id: f.replace(/\.item\.yaml$/, ""),
        modules: list("modules"),
        units: list("units"),
        unit: fields.unit,
        fields,
      }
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

/**
 * Each item's computed fields, from the unit checks it names and the probes, with the row it adds to
 * `unit`'s fold: none when its one check is this unit's own reported row (one requirement, one row).
 */
export function evaluateItems(
  items: Item[],
  checksOf: SetupCheck[] | ((unit: string) => SetupCheck[]),
  env: Record<string, string | undefined>,
  platform: Platform,
  unit?: string
): { item: Item; ev: Evaluation; row: SetupCheck | null }[] {
  const probes = new Map(items.filter(probed).map(i => [i.id, probe(i, env, platform)]))
  const own = typeof checksOf === "function" ? checksOf(unit) : checksOf
  return items.map(item => {
    const ev = evaluate(item, checksOf, probes, platform)
    const named = namedChecks(item)
    const shown =
      named.length === 1 && named[0].unit === (unit ?? named[0].unit) && own.some(c => c.id === named[0].check)
    return { item, ev, row: shown ? null : asCheck(item, ev) }
  })
}

/**
 * The units `dt status`, `dt doctor` and `dt setup` drive, with their items merged in (ESI D1, D8, D9,
 * D18): a record joins the unit compile resolved for each module that declares it — named, the
 * package's one unit, or the one the engine synthesizes for a package with no unit. An item adds its row
 * to the unit's inspect, its input and `.env` write when the engine performs it, its download facts to
 * the action it names, and, for a permission, an entry no flag can run. A unit with no items is unchanged.
 */
export function assemble(ws: Workspace, base: DrivenUnit[]): DrivenUnit[] {
  const items = readItems(ws)
  if (!items.length) return base
  const all = [...base]
  for (const item of items)
    item.modules.forEach((module, k) => {
      const id = item.units[k]
      if (!id || all.some(u => u.id === id && u.module === module)) return
      all.push({
        id,
        version: 1,
        module,
        dir: discoverModules(ws.root, ws.pkg).modules.find(m => m.name === module)?.root,
        declared: new Set(),
        inputs: [],
        inspect: () => ({ checks: [] }),
        plan: () => ({}),
      })
    })
  const peer = (id: string): DrivenUnit | undefined => all.find(u => u.id === id)
  return all.map(u => {
    const mine = items.filter(i => i.modules.some((m, k) => m === u.module && i.units[k] === u.id))
    return mine.length ? withItems(ws, u, mine, peer) : u
  })
}

function withItems(ws: Workspace, u: DrivenUnit, items: Item[], peer: (id: string) => DrivenUnit): DrivenUnit {
  const platform = platformOf(ws)
  const keyed = items.filter(i => engineKey(i.fields))
  const inputs: SetupInput[] = keyed.map(({ fields: f }) => ({
    id: f.env,
    kind: (f.input ?? (f.kind === "path" ? "path" : "string")) as SetupInput["kind"],
    env: f.env,
    required: f.needed !== "optional",
    title: f.name ?? f.env,
  }))
  // a record several modules declare reads every unit's check it names: one state, the least ready
  const several = items.filter(i => namedChecks(i).length > 1)
  const evaluated = (ctx: SetupContext) => {
    const checks = safeInspect(u, ctx)
    const others = new Map<string, SetupCheck[]>([[u.id, checks]])
    const checksOf = (id: string): SetupCheck[] => {
      if (!others.has(id)) {
        const p = peer(id)
        others.set(id, p ? safeInspect(p, { ...ctx, receiptDir: receiptDir(ws, id) }) : [])
      }
      return others.get(id)
    }
    // this unit's own check rows of such a record give way to the record's one row
    const merged = new Set(
      several.flatMap(i =>
        namedChecks(i)
          .filter(c => c.unit === u.id)
          .map(c => c.check)
      )
    )
    const evs = evaluateItems(items, checksOf, ctx.env, platform, u.id)
    // an absent optional item with no default reads missing on its row, which the unit's line skips —
    // the item's own row, or the one check of this unit it names
    const absent = (x: (typeof evs)[number]) =>
      x.item.fields.needed === "optional" && x.item.fields.default === undefined && x.ev.state === "missing"
    for (const x of evs) if (x.row && absent(x)) x.row.optional = true
    const quiet = new Set(evs.filter(x => !x.row && absent(x)).map(x => namedChecks(x.item)[0].check))
    return {
      checks: checks.filter(c => !merged.has(c.id)).map(c => (quiet.has(c.id) ? { ...c, optional: true } : c)),
      items: evs,
    }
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
        const named = items.find(i => i.unit === u.id && i.fields.action === a.id && i.fields.download)
        return named ? { ...a, download: named.fields.download } : a
      })
      for (const { fields: f, id } of keyed)
        if (given[f.env] !== undefined || f.needed !== "optional")
          actions.push({ id: `item:${id}`, title: `write ${f.env} into .env`, env: { [f.env]: given[f.env] } })
      for (const { item, ev } of evaluated(ctx).items)
        if (item.fields.kind === "permission" && ev.state !== "ready" && ev.state !== "not-needed-here")
          actions.push({
            id: `item:${item.id}`,
            title: item.fields.name,
            state: "owner",
            reason: instructionOf(item.fields),
          })
      return { ...planned, actions }
    },
  }
}

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { MANAGED_BLOCKS } from "./consts.ts"
import type { Capability } from "./types.ts"
import { engineId, readManifest } from "../runtime/runtime.ts"
import type { DoctorRow, SetupContext, Workspace } from "../types.ts"
import { safeInspect } from "../setup/safeInspect.ts"
import { satisfies } from "../lib/npm/satisfies.ts"
import { receiptDir, unitEnv } from "../setup/setup.ts"
import { unitEnvFor } from "../setup/unitEnvFor.ts"
import { units } from "../setup/units.ts"
import { sourceOf } from "../setup/items/envStatus.ts"
import { userFileConditions } from "../setup/lib/envTarget.ts"
import { envDeclarations } from "../setup/lib/secretKeys.ts"
import { rowsMergeRows } from "../lib/git/rowsMerge.ts"
import { ENV_DISPLAY, layeredEnv } from "../workspace/layeredEnv.ts"
import type { LayeredValue } from "../workspace/layeredEnv.ts"

const STATES = new Set(["ok", "warn", "bad"])

const UNIT_STATE: Record<string, DoctorRow["state"]> = {
  ready: "ok",
  configured: "ok",
  unverified: "warn",
  missing: "warn",
  blocked: "bad",
}

const RANK: Record<DoctorRow["state"], number> = { ok: 0, warn: 1, bad: 2 }

const verdictOf = (checks: DoctorRow[]): "READY" | "DEGRADED" | "UNAVAILABLE" =>
  checks.some(k => k.state === "bad") ? "UNAVAILABLE" : checks.some(k => k.state === "warn") ? "DEGRADED" : "READY"

const hasBlock = (file: string): boolean => {
  try {
    const text = fs.readFileSync(file, "utf8")
    return MANAGED_BLOCKS.some(b => text.includes(b.begin))
  } catch {
    return false
  }
}

/** The engine's rows: its version, the Node it runs on, and the harness files the last compile wrote. */
function engineChecks(root: string): DoctorRow[] {
  const need =
    JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")).engines?.node ?? ">=20"
  const node = process.versions.node
  const checks: DoctorRow[] = [
    { label: "engine", state: "ok", detail: engineId() },
    satisfies(node, need) === false
      ? { label: "node", state: "bad", detail: `${node}, needs ${need}`, fix: `install Node.js ${need}` }
      : { label: "node", state: "ok", detail: node },
  ]
  const manifest = readManifest(root)
  if (!manifest)
    return [...checks, { label: "harness files", state: "bad", detail: "never compiled", fix: "dt compile" }]
  const blocks = manifest["adapter-blocks"] ?? []
  const missing = [
    ...blocks.filter(f => !hasBlock(path.join(root, f))),
    ...(manifest["adapter-outputs"] ?? []).filter(f => !fs.existsSync(path.join(root, f))),
  ]
  checks.push(
    missing.length
      ? {
          label: "harness files",
          state: "warn",
          detail: `${missing.length} missing (${missing.slice(0, 3).join(", ")})`,
          fix: "dt compile",
        }
      : { label: "harness files", state: "ok", detail: blocks.join(", ") || "no harness declared" }
  )
  return checks
}

/** `~` for the home folder: the user file's place is the engine's constant, never a key's value. */
const tilde = (p: string): string => {
  const home = os.homedir()
  return p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p
}

/**
 * The env section (cr-dt-012, ENV D7, D11): the user file's path and each of its three conditions, a
 * warning per key the shell hides a file's value of, and one per `scope: workspace` key the user file
 * holds. Keys and file names only, never a value.
 */
function envChecks(ws: Workspace, values: Map<string, LayeredValue>): DoctorRow[] {
  const { where, conditions } = userFileConditions(tilde)
  const checks: DoctorRow[] = conditions.length
    ? conditions.map(c => ({ label: "user file", state: "warn", detail: `${where} — ${c.reason}`, fix: c.fix }))
    : [{ label: "user file", state: "ok", detail: where }]
  const keys = [...values.keys()].sort()
  for (const key of keys) {
    const v = values.get(key)
    if (v.source !== "shell" || !v.hides.length) continue
    checks.push({
      label: key,
      state: "warn",
      detail: `the shell's export hides ${v.hides.map(h => ENV_DISPLAY[h]).join(" and ")} — this terminal reads the shell's value, an app started from the Dock reads the file's`,
      fix: `unset ${key} in your shell profile, or dt env unset ${key}`,
    })
  }
  const decls = envDeclarations(ws)
  for (const key of keys) {
    const v = values.get(key)
    if (v.source !== "user" && !v.hides.includes("user")) continue
    if (!(decls.get(key) ?? []).some(d => d.scope === "workspace")) continue
    checks.push({
      label: key,
      state: "warn",
      detail: `scope: workspace, but the user file holds it — every workspace without its own value reads it`,
      fix: `dt env move ${key} --to workspace`,
    })
  }
  return checks
}

/**
 * Every capability with its verdict. An extension's doctor that throws, or returns a row with an
 * unknown state, reads as a failure of that extension rather than a crash.
 */
export async function doctorBoard(ws: Workspace, dt: SetupContext["dt"]): Promise<Capability[]> {
  const values = layeredEnv(ws)
  const caps: Capability[] = [
    { name: "engine", checks: engineChecks(ws.root) },
    { name: "env", checks: envChecks(ws, values) },
  ]
  const rows = rowsMergeRows(ws.root)
  if (rows.length) caps.push({ name: "row collections", checks: rows })
  // a setup unit's inspect, as rows: ready/configured → ok, unverified/missing → warn, blocked → bad —
  // so `--strict` fails on what blocks and a never-verified capability reads degraded, never ready
  const env = unitEnv(ws)
  const shared = new Map<string, { row: DoctorRow; modules: string[] }>()
  const relies = new Map<Capability, DoctorRow[]>() // the shared rows a module's heading folds, shown under another
  for (const u of units(ws)) {
    // the rule status and setup apply: a refused secret-path is never handed to the unit, and is its own row
    const { env: unitEnvHere, refused } = unitEnvFor(u, env)
    const checks = [
      ...refused,
      ...safeInspect(u, { root: ws.root, ws, dt, env: unitEnvHere, tty: false, receiptDir: receiptDir(ws, u.id) }),
    ].map(c => (c.id === `${u.id}.inspect` ? { ...c, id: "inspect", fix: `report it to ${u.module}` } : c))
    const rows: DoctorRow[] = [],
      leans: DoctorRow[] = []
    for (const c of checks) {
      const row: DoctorRow = {
        label: c.title ?? c.id,
        state: UNIT_STATE[c.status] ?? "bad",
        detail: c.detail ?? (UNIT_STATE[c.status] ? "" : `unknown status ${JSON.stringify(c.status)}`),
        fix: c.fix,
      }
      // an id several modules declare is one requirement: one row, naming every module that needs it — the
      // record's own row, or the one check it names, read as its row
      const item = u.items?.find(
        i =>
          i.id === c.id ||
          (i.fields.checks?.length === 1 && i.fields.checks[0].unit === u.id && i.fields.checks[0].check === c.id)
      )
      const key = item?.id
      if (item?.fields.env) Object.assign(row, sourceOf(values.get(item.fields.env), item))
      const first = key && shared.get(key)
      if (first) {
        // shown once, under the first module, in the worse of the two states (required if either says so);
        // this module's heading still folds it, so it never reads READY while that row is not ready
        first.modules.push(u.module)
        if (RANK[row.state] > RANK[first.row.state])
          Object.assign(first.row, { state: row.state, detail: row.detail, fix: row.fix })
        leans.push(first.row)
      } else rows.push(row)
      if (key && !first) shared.set(key, { row, modules: [u.module] })
    }
    const cap = { name: u.id, checks: rows }
    caps.push(cap)
    if (leans.length) relies.set(cap, leans)
  }
  for (const { row, modules } of shared.values())
    if (modules.length > 1) row.label += ` (needed by ${modules.map(m => m.replace(/^@[^/]+\//, "")).join(", ")})`
  for (const e of (ws.extensions ?? []).filter(x => x.doctor)) {
    const name = e.name.replace(/^@[^/]+\//, "")
    let checks: DoctorRow[]
    try {
      checks = ((await e.doctor({ root: ws.root, ws, dt })) as DoctorRow[] | null | undefined) ?? []
    } catch (err) {
      checks = [{ label: "doctor", state: "bad", detail: err.message, fix: `report it to ${e.name}` }]
    }
    caps.push({
      name,
      checks: checks.map(k =>
        STATES.has(k?.state) ? k : { ...k, state: "bad", detail: `unknown state ${JSON.stringify(k?.state)}` }
      ),
    })
  }
  return caps.map(c => ({ ...c, verdict: verdictOf([...c.checks, ...(relies.get(c) ?? [])]) }))
}

import fs from "node:fs"
import path from "node:path"
import type { Workspace } from "../../types.ts"
import { discoverModules } from "../../workspace/discoverModules.ts"
import { readItems } from "../items/assemble.ts"
import { manifestKeys } from "./manifestKeys.ts"

/** One declaration of an env key: an item, a manifest entry or a unit input, with what it says. */
export interface EnvDecl {
  /** where it is declared, as a refusal names it */
  from: string
  /** the package that declares it */
  module?: string
  secret?: boolean
  scope?: "user" | "workspace"
  input?: string
}

const SECRET_SUFFIX = /_(TOKEN|SECRET|PASSWORD|API_KEY|PRIVATE_KEY)$/

/**
 * Is `key`'s value a secret (ENV D8)? When a declaration says `secret: true`; or when its name ends in a
 * secret suffix and no declaration says `input: path`, `input: secret-path` or `secret: false`.
 */
export function isSecret(key: string, decls: EnvDecl[]): boolean {
  if (decls.some(d => d.secret === true)) return true
  return (
    SECRET_SUFFIX.test(key) && !decls.some(d => d.secret === false || d.input === "path" || d.input === "secret-path")
  )
}

/**
 * Does `key` name a secret file (ENV D23's wording)? When an item or a manifest entry declares
 * `input: secret-path`, or a unit input is of kind `secret-path`. Every render that treats a secret path
 * like a secret, and the absolute-or-`~` check, read this one predicate.
 */
export const isSecretPath = (_key: string, decls: EnvDecl[]): boolean => decls.some(d => d.input === "secret-path")

/** Each installed module's `dreamteamer` block, by package name (the workspace's own excluded). */
export function moduleManifests(ws: Workspace): { name: string; dreamteamer?: Record<string, unknown> }[] {
  const out: { name: string; dreamteamer?: Record<string, unknown> }[] = []
  for (const m of discoverModules(ws.root, ws.pkg).modules) {
    if (m.root === ws.root) continue
    try {
      out.push({
        name: m.name,
        dreamteamer: JSON.parse(fs.readFileSync(path.join(m.root, "package.json"), "utf8")).dreamteamer,
      })
    } catch {
      /* an unreadable package declares nothing */
    }
  }
  return out
}

/**
 * Every declaration of every env key in this workspace, gathered once: the compiled setup items, each
 * module's and the workspace's `dreamteamer.env` / `vars` entries, and the loaded units' inputs.
 */
export function envDeclarations(ws: Workspace): Map<string, EnvDecl[]> {
  const out = new Map<string, EnvDecl[]>()
  const add = (key: string, d: EnvDecl): void => void (out.get(key) ?? out.set(key, []).get(key)).push(d)
  for (const i of readItems(ws)) {
    const f = i.fields
    if (typeof f.env !== "string" || (f.kind !== "env-var" && f.kind !== "path")) continue
    // one record per key (ESI D18): one declaration for each module its `modules` names
    for (const module of i.modules.length ? i.modules : [undefined])
      add(f.env, {
        from: `env/${i.id}`,
        module,
        ...(typeof f.secret === "boolean" ? { secret: f.secret } : {}),
        ...(f.scope === "user" || f.scope === "workspace" ? { scope: f.scope } : {}),
        input: f.input ?? (f.kind === "path" ? "path" : "string"),
      })
  }
  const entriesOf = (name: string, dt: Record<string, unknown> | undefined) => {
    for (const k of ["env", "vars"] as const)
      for (const e of manifestKeys(dt?.[k]))
        add(e.name, {
          from: `${name}'s dreamteamer.${k}`,
          module: name,
          ...(e.secret !== undefined ? { secret: e.secret } : {}),
          ...(e.input ? { input: e.input } : {}),
          scope: e.scope,
        })
  }
  for (const m of moduleManifests(ws)) entriesOf(m.name, m.dreamteamer)
  entriesOf("the workspace", ws.pkg.dreamteamer as Record<string, unknown> | undefined)
  for (const e of ws.extensions ?? [])
    for (const u of e.setup ?? [])
      for (const i of u.inputs ?? [])
        if (i.env) add(i.env, { from: `unit ${u.id} input ${i.id}`, module: e.name, input: i.kind })
  return out
}

/** The keys whose value is a secret (ENV D8), from every declaration in the workspace. */
export const secretNames = (ws: Workspace): Set<string> =>
  new Set([...envDeclarations(ws)].filter(([k, d]) => isSecret(k, d)).map(([k]) => k))

/** The keys no template renders: a secret, or a secret file's path (`renderTemplate` refuses them). */
export const unrenderedNames = (ws: Workspace): Set<string> =>
  new Set([...envDeclarations(ws)].filter(([k, d]) => isSecret(k, d) || isSecretPath(k, d)).map(([k]) => k))

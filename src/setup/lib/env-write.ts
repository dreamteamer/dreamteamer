import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Workspace } from "../../types.ts"
import { RUNTIME_DIR } from "../../runtime/consts.ts"
import { load } from "../../lib/yaml.ts"
import { walk } from "../../lib/walk.ts"
import { ENV_DISPLAY, flatEnv, layeredEnv, readEnvLayer } from "../../workspace/layeredEnv.ts"
import type { EnvSource } from "../../workspace/layeredEnv.ts"
import { platformOf, readItems } from "../items/assemble.ts"
import { inside, probe, SYNCED } from "../items/probe.ts"
import type { Item } from "../items/types.ts"
import { expandHome } from "../setup.ts"
import { envTarget } from "./envTarget.ts"
import type { EnvTarget } from "./envTarget.ts"
import { fingerprint } from "./fingerprint.ts"
import { leftoverTemps } from "./leftoverTemps.ts"
import { envDeclarations, isSecretPath } from "./secretKeys.ts"
import type { EnvDecl } from "./secretKeys.ts"
import { setEnvValues, unsetEnvValue } from "./setEnvValues.ts"
import { parseEnvValues } from "../../workspace/parseEnvValues.ts"
import { writeEnvAtomic } from "./writeEnvAtomic.ts"

/**
 * Why an env write was refused. `code` is the rule's name — `key` · `value` · `twice` · `symlink` ·
 * `not-file` · `changed` (the writers before cr-dt-012), and `undeclared` · `rule` · `relative-path` ·
 * `exposed` · `mode` · `leftover` · `both-flags` · `rows-key` · `secret-on-command-line` · `needs-terminal` ·
 * `shell-only` · `occupied` · `absent` · `both-files` · `multi-line` · `folder-mode`. `exit` is the CLI's exit
 * code (1 by default). No message ever carries the value.
 */
export class EnvRefusal extends Error {
  code: string
  exit: 1 | 2 | 3
  constructor(code: string, message: string, exit: 1 | 2 | 3 = 1) {
    super(message)
    this.code = code
    this.exit = exit
  }
}

export const tempPrefix = (target: string): string => `${path.basename(target)}.setup-`

export type EnvLayer = "workspace" | "user"

/** What a write left: the file it changed, the key's state and source now, its reach, and whether to recompile. */
export interface EnvWriteResult {
  key: string
  layer: EnvLayer
  state: string
  source: EnvSource | "default" | null
  /** a change to the user file reaches every workspace without its own value */
  reach?: string
  /** a storage path names the key: `dt compile` picks the change up */
  recompile: boolean
  /** whether the file changed (false: it already held this, or did not hold the key) */
  changed: boolean
  /** a rows key: its row count after the write, or the rows an unset removed */
  rows?: number
}

export interface EnvWriteOptions {
  layer?: EnvLayer
  /** a rows key: append the value's rows to what the target file holds, never replace it whole */
  append?: boolean
  /** the shell layer the result is read against; the process's own by default */
  processEnv?: NodeJS.ProcessEnv
  /** a test seam: runs after the plan and before the write */
  _afterPlan?: () => void
}

const present = (v: string | undefined): v is string => typeof v === "string" && v.trim() !== ""

/** The env items that name `key`. */
const itemsOf = (ws: Workspace, key: string): Item[] =>
  readItems(ws).filter(i => i.fields.env === key && (i.fields.kind === "env-var" || i.fields.kind === "path"))

/**
 * The target of a write with no flag (ENV D5): `scope: workspace` → the workspace `.env`; else the
 * highest file that already holds the key; else the user file.
 */
export function targetLayer(ws: Workspace, key: string, decls: EnvDecl[], flag?: EnvLayer): EnvLayer {
  if (flag) return flag
  if (decls.some(d => d.scope === "workspace")) return "workspace"
  if (present(readEnvLayer(ws, "workspace").get(key))) return "workspace"
  return "user"
}

function declared(ws: Workspace, key: string): EnvDecl[] {
  const decls = envDeclarations(ws).get(key) ?? []
  if (!decls.length)
    throw new EnvRefusal(
      "undeclared",
      `${key} is declared by no installed module and not by this workspace — declare it in package.json's dreamteamer.vars, or install the module that reads it`
    )
  return decls
}

const realOr = (p: string): string => {
  try {
    return fs.realpathSync(p)
  } catch {
    return p
  }
}

/** The item's rules (path rules and `values`), then ENV D23: each refusal names the rule, never the value. */
function checkValue(ws: Workspace, key: string, value: string, decls: EnvDecl[], layer: EnvLayer): void {
  const home = os.homedir()
  const stays = "the value it held stays"
  for (const item of itemsOf(ws, key)) {
    const f = item.fields
    if (f.values && !f.values.includes(value))
      throw new EnvRefusal(
        "rule",
        `${key} is not one of the allowed values (${f.values.join(", ")}) — item ${item.id}; ${stays}`
      )
    if (f.kind !== "path") continue
    const p = path.resolve(ws.root, expandHome(value, home))
    const roots = [ws.root, realOr(ws.root)]
    if (f.outside_workspace && roots.some(r => inside(p, r) || inside(realOr(p), r)))
      throw new EnvRefusal(
        "rule",
        `${key} lies inside the workspace — item ${item.id} asks for a path outside it; ${stays}`
      )
    if (f.local && SYNCED.some(d => inside(p, path.join(home, d))))
      throw new EnvRefusal(
        "rule",
        `${key} lies in a cloud-synced folder — item ${item.id} asks for a local path; ${stays}`
      )
    if (f.owner_only && process.platform !== "win32") {
      let mode = 0
      try {
        mode = fs.statSync(p).mode
      } catch {
        /* a path that does not exist yet has no mode to judge */
      }
      if (mode & 0o077)
        throw new EnvRefusal(
          "rule",
          `${key} names a path other users can read — item ${item.id} asks for it owner-only (chmod go-rwx it); ${stays}`
        )
    }
  }
  const isPath = decls.some(d => d.input === "path") || isSecretPath(key, decls)
  if (layer === "user" && isPath && !(path.isAbsolute(value) || value.startsWith("~")))
    throw new EnvRefusal(
      "relative-path",
      `${key}: the user file is read by every workspace — give an absolute or ~ path`
    )
}

/** The target, its exposure judged: a file others could read or git could commit is never written. */
function safeTarget(ws: Workspace, layer: EnvLayer): EnvTarget {
  const target = envTarget(ws, layer)
  const e = target.exposure()
  if (!e.safe) throw new EnvRefusal(e.code ?? "exposed", e.reason ?? `${target.display} is not safe to write`)
  return target
}

const readText = (file: string): string => {
  try {
    return fs.readFileSync(file, "utf8")
  } catch {
    return ""
  }
}

/**
 * Rewrite one target file: the fingerprint taken as the plan starts, the leftover temps swept, the new
 * text computed, then the atomic write — refused, "run it again", when the file moved in between.
 * Returns whether anything changed.
 */
function rewrite(target: EnvTarget, change: (text: string) => string, afterPlan?: () => void): boolean {
  const expect = fingerprint(target)
  const temps = leftoverTemps(target)
  if (temps.length)
    throw new EnvRefusal(
      "leftover",
      `temporary files from an interrupted write sit beside ${target.display} (${temps.join(", ")}) — review and delete them first`
    )
  const before = readText(target.real)
  const after = change(before)
  if (after === before) return false
  afterPlan?.()
  writeEnvAtomic(target, after, expect)
  return true
}

/** The compiled descriptors whose `storage.path` names `${env:KEY}`. */
export function storageNames(ws: Pick<Workspace, "root">, key: string): string[] {
  const dir = path.join(ws.root, RUNTIME_DIR, "collections")
  if (!fs.existsSync(dir)) return []
  const ref = `\${env:${key}}`
  const out: string[] = []
  for (const f of walk(dir)) {
    if (!f.endsWith(".collection.yaml")) continue
    const text = fs.readFileSync(f, "utf8")
    if (!text.includes(ref)) continue
    const doc = load<{ name?: string; storage?: { path?: unknown } }>(text)
    if (typeof doc?.storage?.path === "string" && doc.storage.path.includes(ref))
      out.push(doc.name ?? path.basename(f, ".collection.yaml"))
  }
  return out
}

/** The key's state and source after a write, read through the layers as every reader reads it. */
function resultOf(
  ws: Workspace,
  key: string,
  layer: EnvLayer,
  processEnv: NodeJS.ProcessEnv,
  { changed = false, reach, rows }: { changed?: boolean; reach?: string; rows?: number } = {}
): EnvWriteResult {
  const lv = layeredEnv(ws, processEnv).get(key)
  const item = itemsOf(ws, key)[0]
  let state = lv ? "set" : "missing"
  let source: EnvWriteResult["source"] = lv?.source ?? null
  if (item) {
    state = probe(item, flatEnv(ws, processEnv), platformOf(ws)).status
    if (!lv && item.fields.needed === "optional" && item.fields.default !== undefined) source = "default"
  }
  return {
    key,
    layer,
    state,
    source,
    ...(reach && changed ? { reach } : {}),
    recompile: storageNames(ws, key).length > 0,
    changed,
    ...(rows !== undefined ? { rows } : {}),
  }
}

const rowCount = (v: string | undefined): number => (v ?? "").split("\n").filter(r => r.trim() !== "").length

/** A change to the user file reaches every workspace without its own value (ENV D16). */
export const REACH = {
  set: "other workspaces without their own value now read this",
  unset: "other workspaces without their own value now read it missing",
} as const

/**
 * THE writer of one env value (cr-dt-012, ENV D5, D6): `dt env set`, the host's `POST /env/<KEY>`, and
 * `dt setup`'s engine-performed steps call it. Checks, in order: the key is declared; the item's rules
 * hold; ENV D23 (a path bound for the user file is absolute or `~`); the target is safe; the file is still
 * the one planned. A rows key takes `append` and nothing else: without it, `rows-key` (exit 2).
 */
export function setEnv(ws: Workspace, key: string, value: string, opts: EnvWriteOptions = {}): EnvWriteResult {
  const decls = declared(ws, key)
  // a rows key is never replaced whole (ENV D22): the one writer refuses it, so every caller is held to it
  if (!opts.append && decls.some(d => d.input === "rows"))
    throw new EnvRefusal(
      "rows-key",
      `${key} is a rows key — a write appends rows (dt env add ${key} [ROW]); it is never replaced whole`,
      2
    )
  const layer = targetLayer(ws, key, decls, opts.layer)
  checkValue(ws, key, value, decls, layer)
  const target = safeTarget(ws, layer)
  let written = value
  const changed = rewrite(
    target,
    text => {
      // a rows key grows by its new rows; the rows another file holds are never copied in (ENV D16, D22)
      const held = opts.append ? parseEnvValues(text.replace(/^\uFEFF/, "")).get(key) : undefined
      written = present(held) ? `${held}\n${value}` : value
      return setEnvValues(text, { [key]: written }).text
    },
    opts._afterPlan
  )
  const rows = decls.some(d => d.input === "rows") ? rowCount(written) : undefined
  return resultOf(ws, key, layer, opts.processEnv ?? process.env, {
    changed,
    reach: layer === "user" ? REACH.set : undefined,
    rows,
  })
}

/**
 * Remove a key from the file it is read from, or from the flagged file. A key only the shell holds is
 * refused: "unset it in your shell".
 */
export function unsetEnv(ws: Workspace, key: string, opts: EnvWriteOptions = {}): EnvWriteResult {
  const decls = declared(ws, key)
  const processEnv = opts.processEnv ?? process.env
  let layer = opts.layer
  if (!layer) {
    const holds = (l: EnvLayer) => readEnvLayer(ws, l).has(key)
    layer = holds("workspace") ? "workspace" : holds("user") ? "user" : undefined
    if (!layer) {
      if (present(processEnv[key]))
        throw new EnvRefusal("shell-only", `${key} is held only by the shell — unset it in your shell`)
      return resultOf(ws, key, "user", processEnv)
    }
  }
  const target = safeTarget(ws, layer)
  let rows = 0
  const changed = rewrite(
    target,
    text => {
      const out = unsetEnvValue(text, key)
      rows = out.rows
      return out.text
    },
    opts._afterPlan
  )
  return resultOf(ws, key, layer, processEnv, {
    changed,
    reach: layer === "user" ? REACH.unset : undefined,
    ...(decls.some(d => d.input === "rows") ? { rows } : {}),
  })
}

/**
 * Move keys between the two files (ENV D16), the only mover: refused when the target already holds a key
 * ("unset it there first") or the source holds none. Every check runs for every key before anything is
 * written; the target is written once, then the source. A failed removal says the key is in both files.
 */
export function moveEnv(
  ws: Workspace,
  keys: string[],
  to: EnvLayer,
  opts: Omit<EnvWriteOptions, "layer"> = {}
): EnvWriteResult[] {
  const from: EnvLayer = to === "user" ? "workspace" : "user"
  const src = readEnvLayer(ws, from),
    dst = readEnvLayer(ws, to)
  const values: Record<string, string> = {}
  for (const key of keys) {
    const decls = declared(ws, key)
    if (dst.has(key))
      throw new EnvRefusal(
        "occupied",
        `${key} is already in ${ENV_DISPLAY[to]} — unset it there first; nothing was moved`
      )
    const value = src.get(key)
    if (!present(value)) throw new EnvRefusal("absent", `${key} is not in ${ENV_DISPLAY[from]} — nothing was moved`)
    checkValue(ws, key, value, decls, to)
    values[key] = value
  }
  const target = safeTarget(ws, to)
  const source = safeTarget(ws, from)
  rewrite(target, text => setEnvValues(text, values).text, opts._afterPlan)
  try {
    rewrite(source, text => keys.reduce((t, k) => unsetEnvValue(t, k).text, text))
  } catch (e) {
    const one = keys.length === 1
    throw new EnvRefusal(
      "both-files",
      `${keys.join(", ")} ${one ? "is" : "are"} now in both files, and ${ENV_DISPLAY.workspace} still wins — removing ${one ? "it" : "them"} from ${ENV_DISPLAY[from]} failed: ${e instanceof EnvRefusal ? e.message : "the file could not be written"}`
    )
  }
  const processEnv = opts.processEnv ?? process.env
  return keys.map(k =>
    resultOf(ws, k, to, processEnv, { changed: true, reach: to === "user" ? REACH.set : REACH.unset })
  )
}

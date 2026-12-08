import fs from "node:fs"
import path from "node:path"
import type { SetupCheck } from "../../types.ts"
import { expandHome } from "../setup.ts"
import type { Item, Platform } from "./types.ts"

/** Whether one of the three built-in probes reads an item: an env-var or path naming its key, a tool naming its executable. */
export const probed = ({ fields: f }: Item): boolean =>
  f.check === undefined && (f.kind === "tool" ? typeof f.tool?.name === "string" : typeof f.env === "string")

/** Folders a cloud client syncs, under the home folder: a `local: true` path lies in none of them. */
export const SYNCED = ["Library/CloudStorage", "Library/Mobile Documents", "Dropbox", "OneDrive", "Google Drive"]

export const inside = (p: string, dir: string): boolean => p === dir || p.startsWith(dir + path.sep)

/**
 * The closed, engine-owned probes (ESI D5): local, synchronous, no network, nothing written. An env-var
 * is set, not empty and inside `values`; a path exists and keeps its rules; a tool is an executable on
 * PATH. No value reaches the detail, secret or not. Unset, an optional item with a default reads ready.
 */
export function probe(item: Item, env: Record<string, string | undefined>, platform: Platform): SetupCheck {
  const f = item.fields
  const row = (status: string, detail: string): SetupCheck => ({
    id: item.id,
    status,
    title: f.name ?? item.id,
    detail,
  })
  if (f.kind === "tool") {
    const exts = platform.os === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""]
    const found = (env.PATH ?? "")
      .split(path.delimiter)
      .some(dir => exts.some(x => executable(path.join(dir, f.tool.name + x))))
    return found ? row("ready", "on PATH") : row("missing", `${f.tool.name} is not on PATH`)
  }
  const value = env[f.env]
  if (value === undefined || value.trim() === "")
    return f.needed === "optional" && f.default !== undefined
      ? row("ready", `unset; falls back to ${f.default}`)
      : row("missing", `${f.env} is unset`)
  // no detail ever carries the value, secret or not (ESI D5, revised): only that it is set, or outside `values`
  if (f.kind === "env-var")
    return f.values && !f.values.includes(value) ? row("blocked", "not one of the allowed values") : row("ready", "set")
  const p = path.resolve(platform.root, expandHome(value, platform.home))
  let st: fs.Stats
  try {
    st = fs.statSync(p)
  } catch {
    return row("missing", `${f.env} names a path that does not exist`)
  }
  if (f.outside_workspace && inside(p, platform.root)) return row("blocked", `${f.env} lies inside the workspace`)
  if (f.owner_only && platform.os !== "win32" && st.mode & 0o077)
    return row("blocked", `${f.env} is readable by other users — chmod go-rwx it`)
  if (f.local && SYNCED.some(d => inside(p, path.join(platform.home, d))))
    return row("blocked", `${f.env} lies in a cloud-synced folder`)
  return row("ready", "exists")
}

function executable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

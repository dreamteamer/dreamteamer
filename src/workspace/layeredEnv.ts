import fs from "node:fs"
import path from "node:path"
import { parseEnvValues } from "./parseEnvValues.ts"
import { userEnvPath } from "./userEnvPath.ts"
import type { Workspace } from "../types.ts"

/** The layer an env value is read from, highest first. */
export type EnvSource = "shell" | "workspace" | "user"

/** One key's winning value, its layer, and the lower file layers that also hold it. */
export interface LayeredValue {
  value: string
  source: EnvSource
  hides: ("workspace" | "user")[]
}

/** How a person is told which file a layer is: the same words in every output. */
export const ENV_DISPLAY = { workspace: "this workspace's .env", user: "the user file" } as const

const fileOf = (ws: Pick<Workspace, "root">, layer: "workspace" | "user"): string =>
  layer === "workspace" ? path.join(ws.root, ".env") : userEnvPath()

/**
 * One file's own values: the workspace `.env` (a linked worktree's link is followed) or the user file.
 * A missing or unreadable file holds nothing. For a setup action that appends to one layer.
 */
export function readEnvLayer(ws: Pick<Workspace, "root">, layer: "workspace" | "user"): Map<string, string> {
  try {
    return parseEnvValues(fs.readFileSync(fileOf(ws, layer), "utf8"))
  } catch {
    return new Map()
  }
}

const present = (v: string | undefined): v is string => typeof v === "string" && v.trim() !== ""

/**
 * THE engine reader of env values (cr-dt-012, ENV D3): the shell, then the workspace `.env`, then the user
 * file. A value that is empty or whitespace is absent in its layer, and the next one answers (ENV D4). An
 * item's default is never a value here — the probe keeps its own fallback.
 */
export function layeredEnv(
  ws: Pick<Workspace, "root">,
  processEnv: NodeJS.ProcessEnv = process.env
): Map<string, LayeredValue> {
  const files = { workspace: readEnvLayer(ws, "workspace"), user: readEnvLayer(ws, "user") }
  const keys = new Set([...Object.keys(processEnv), ...files.workspace.keys(), ...files.user.keys()])
  const out = new Map<string, LayeredValue>()
  for (const key of keys) {
    const layers: [EnvSource, string | undefined][] = [
      ["shell", processEnv[key]],
      ["workspace", files.workspace.get(key)],
      ["user", files.user.get(key)],
    ]
    const held = layers.filter(([, v]) => present(v))
    if (!held.length) continue
    const [[source, value], ...lower] = held
    out.set(key, { value: value as string, source, hides: lower.map(([s]) => s as "workspace" | "user") })
  }
  return out
}

/** The winning values only — the shape `unitEnv` gave its callers. */
export function flatEnv(
  ws: Pick<Workspace, "root">,
  processEnv: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  return Object.fromEntries([...layeredEnv(ws, processEnv)].map(([k, v]) => [k, v.value]))
}

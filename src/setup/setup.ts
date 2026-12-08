import path from "node:path"
import { flatEnv } from "../workspace/layeredEnv.ts"
import { RUNTIME_DIR } from "../runtime/consts.ts"
import type { Workspace } from "../types.ts"
import type { InputProblem } from "./types.ts"
import { EXIT } from "../lib/consts.ts"

export class SetupUsage extends Error {
  code: number
  constructor(m: string) {
    super(m)
    this.code = EXIT.usage
  }
}

export const usage = (m: string): SetupUsage => new SetupUsage(m)

export const expandHome = (p: string, home: string): string =>
  typeof p === "string" && (p === "~" || p.startsWith("~/")) ? path.join(home, p.slice(1)) : p

/** The env keys a unit must not see: those whose value the engine refused for it. */
export const droppedKeys = (problems: InputProblem[], unitId: string): string[] => [
  ...new Set(problems.filter(p => p.unit === unitId && p.env).map(p => p.env)),
]

export const skippedUnits = (ws: Workspace): string[] => ws.pkg?.dreamteamer?.setup?.skipped ?? []

export const receiptDir = (ws: Workspace, unitId: string): string => path.join(ws.root, RUNTIME_DIR, "setup", unitId)

/** The environment a unit sees: the layers, flattened — the shell, then the workspace `.env`, then the user file (cr-dt-012). */
export function unitEnv(ws: Workspace, processEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return flatEnv(ws, processEnv)
}

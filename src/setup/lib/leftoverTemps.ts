import fs from "node:fs"
import path from "node:path"
import { tempPrefix } from "./env-write.ts"
import type { EnvTarget } from "./envTarget.ts"

/** Temporary files an interrupted write of `target` left beside it — a reason to stop and name them. */
export function leftoverTemps(target: string | EnvTarget): string[] {
  const file = typeof target === "string" ? target : target.real
  try {
    return fs
      .readdirSync(path.dirname(file))
      .filter(f => f.startsWith(tempPrefix(file)) && f.endsWith(".tmp"))
      .sort()
  } catch {
    return []
  }
}

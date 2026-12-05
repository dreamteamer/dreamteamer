import { layeredEnv } from "./layeredEnv.ts"
import { manifestNames } from "../setup/lib/manifestKeys.ts"
import type { EnvContext } from "./types.ts"
import type { Workspace } from "../types.ts"

/** What a template renders against: the layered values (shell, workspace `.env`, user file), the root, the declared vars. */
export function envContext(ws: Workspace): EnvContext {
  return {
    env: new Map([...layeredEnv(ws)].map(([k, v]) => [k, v.value])),
    workspaceFolder: ws.root,
    declared: manifestNames(ws.pkg.dreamteamer?.vars),
  }
}

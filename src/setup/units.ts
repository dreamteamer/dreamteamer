import type { Workspace } from "../types.ts"
import { assemble } from "./items/assemble.ts"
import type { DrivenUnit } from "./types.ts"

/** Every setup unit the loaded extensions contribute, with its package — and the setup items merged in. */
export const units = (ws: Workspace): DrivenUnit[] =>
  assemble(
    ws,
    (ws.extensions ?? []).flatMap(e =>
      (e.setup ?? []).map(u => ({
        ...u,
        module: e.name,
        dir: e.dir,
        declared: new Set([...(e.env ?? []), ...(e.vars ?? [])]),
      }))
    )
  )

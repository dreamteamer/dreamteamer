import os from "node:os"
import path from "node:path"
import { EXIT } from "../lib/consts.ts"
import { openWorkspace } from "../openWorkspace.ts"
import { envStatus, WORKSPACE_BLOCK } from "../setup/items/envStatus.ts"
import type { EnvRow, EnvStatus } from "../setup/items/envStatus.ts"

/** `~` for the home folder: the user file's place, the engine's constant, never a key's value. */
const tilde = (p: string): string => {
  const home = os.homedir()
  return p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p
}

const short = (m: string): string => m.replace(/^@[^/]+\//, "")

const sourceText = (r: EnvRow): string =>
  r.source === null ? "—" : `${r.source}${r.hides.length ? ` (hides ${r.hides.join(", ")})` : ""}`

const stateText = (r: EnvRow): string => (r.rows !== undefined ? `${r.state} · ${r.rows} rows` : r.state)

/** The listing (ENV D7): a block per module, each key with needed, state and source; never a value. */
export function renderEnv(st: EnvStatus): string[] {
  const lines = [`user file: ${tilde(st.userFile)}`, ""]
  const keyW = Math.max(0, ...st.rows.map(r => r.key.length))
  const stateW = Math.max(0, ...st.rows.map(r => stateText(r).length))
  const missing = [...new Set(st.rows.filter(r => r.state === "missing").map(r => r.key))]
  for (const m of [...new Set(st.rows.map(r => r.module))]) {
    const rows = st.rows.filter(r => r.module === m)
    const name = m === WORKSPACE_BLOCK ? m : short(m)
    const gone = rows.filter(r => r.state === "missing").length
    const notes = [
      // a module none of whose keys its own items declare
      ...(m !== WORKSPACE_BLOCK && !rows.some(r => r.item?.startsWith(`${short(m)}/`)) ? ["(package.json keys)"] : []),
      ...(gone ? [`${gone} missing`] : []),
    ]
    lines.push(notes.length ? `${name}   ${notes.join("   ")}` : name)
    for (const r of rows)
      lines.push(
        `  ${r.key.padEnd(keyW)}  ${r.needed.padEnd(8)}  ${stateText(r).padEnd(stateW)}  ${sourceText(r)}${r.also.length ? `   also: ${r.also.map(short).join(", ")}` : ""}`.trimEnd()
      )
  }
  lines.push(missing.length ? `${missing.length} missing · next: dt env set ${missing[0]}` : "nothing missing")
  return lines
}

/**
 * `dt env [<module>] [--json]` — every key each installed module needs, with whether it is required, its
 * state and the layer it is read from (shell, this workspace's .env, the user file, or an item's default).
 * Never a value. Exit 0; 2 usage.
 */
export async function envCommand(args: string[]): Promise<number> {
  const json = args.includes("--json")
  const positional = args.filter(a => !a.startsWith("--"))
  if (positional.length > 1) {
    console.error("✖ usage: dt env [<module>] [--json]")
    return EXIT.usage
  }
  const ws = await openWorkspace()
  const module = positional[0]
  const st = envStatus(ws, { module })
  if (module && !st.rows.length) {
    const all = [...new Set(envStatus(ws).rows.map(r => r.module))].map(m => (m === WORKSPACE_BLOCK ? m : short(m)))
    console.error(`✖ no module "${module}" needs an env key — modules that do: ${all.join(", ") || "(none)"}`)
    return EXIT.usage
  }
  if (json) console.log(JSON.stringify(st, null, 2))
  else for (const line of renderEnv(st)) console.log(line)
  return EXIT.done
}

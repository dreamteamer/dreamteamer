import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { EnvRefusal } from "./env-write.ts"
import type { EnvTarget } from "./envTarget.ts"

/**
 * `sha256:<hex>` of a regular file, `absent` when there is none; a symlink or a non-file is refused. Given
 * a target, its real path — a worktree's link already resolved by `envTarget`, the one resolver.
 */
export function fingerprint(target: string | EnvTarget): string {
  const file = typeof target === "string" ? target : target.real
  let st
  try {
    st = fs.lstatSync(file)
  } catch (error) {
    if (error.code === "ENOENT") return "absent"
    throw error
  }
  if (st.isSymbolicLink())
    throw new EnvRefusal(
      "symlink",
      `${path.basename(file)} is a symlink — a symlinked file is never written; replace the link with a regular file first`
    )
  if (!st.isFile()) throw new EnvRefusal("not-file", `${path.basename(file)} is not a regular file`)
  return `sha256:${createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`
}

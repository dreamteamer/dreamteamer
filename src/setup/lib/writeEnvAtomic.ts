import fs from "node:fs"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { EnvRefusal, tempPrefix } from "./env-write.ts"
import { ownerOnlyFolder } from "./envTarget.ts"
import type { EnvTarget } from "./envTarget.ts"
import { fingerprint } from "./fingerprint.ts"

/**
 * Replace the target's file with `content` by rename, only while it still has fingerprint `expect`
 * (`absent` for a file that did not exist). The temporary file sits beside the REAL target, the link is
 * checked again before the rename, and the rename lands on the real path, so a worktree's link stays a
 * link. The temporary file is removed on every failure this process survives; an existing file keeps its
 * mode, a new one is created owner-only, and the user file's folder is made owner-only (`ownerOnlyFolder`). The last check and the
 * rename are two calls, not a compare-and-swap — optimistic, kept as short as it can be.
 */
export function writeEnvAtomic(target: EnvTarget, content: string, expect: string): string {
  const file = target.real
  const stale = () =>
    new EnvRefusal("changed", `${target.display} changed after it was read — nothing was written; run it again`)
  if (fingerprint(target) !== expect) throw stale()
  if (target.layer === "user") ownerOnlyFolder(path.dirname(file))
  let mode = 0o600
  try {
    mode = fs.statSync(file).mode & 0o777
  } catch {
    /* a new file */
  }
  const temp = path.join(path.dirname(file), `${tempPrefix(file)}${process.pid}.${randomBytes(6).toString("hex")}.tmp`)
  const fd = fs.openSync(temp, "wx", mode)
  try {
    try {
      fs.writeFileSync(fd, content)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    if (target.recheck() !== file) throw stale()
    if (fingerprint(target) !== expect) throw stale()
    fs.renameSync(temp, file)
  } catch (error) {
    fs.rmSync(temp, { force: true })
    throw error
  }
  return fingerprint(target)
}

import fs from "node:fs"
import path from "node:path"
import type { Workspace } from "../../types.ts"
import { describeCheckout } from "../../lib/git/describeCheckout.ts"
import { ENV_DISPLAY } from "../../workspace/layeredEnv.ts"
import { userEnvPath } from "../../workspace/userEnvPath.ts"
import { EnvRefusal } from "./env-write.ts"
import { gitExposure } from "./gitExposure.ts"

/** Where an env write lands: the file's real path, how a person is told which file, and its exposure check. */
export interface EnvTarget {
  layer: "workspace" | "user"
  /** the real path written — through a worktree's link to the primary checkout's `.env` */
  real: string
  display: (typeof ENV_DISPLAY)["workspace" | "user"]
  /** could the file's contents be read by others or committed? `code` names the rule */
  exposure: () => { safe: boolean; reason?: string; code?: "exposed" | "mode" | "folder-mode" }
  /** resolve again: the writer checks the link once more just before its rename */
  recheck: () => string
}

const lstat = (p: string): fs.Stats | null => {
  try {
    return fs.lstatSync(p)
  } catch (e) {
    if (e.code === "ENOENT") return null
    throw e
  }
}

const real = (p: string): string | null => {
  try {
    return fs.realpathSync(p)
  } catch {
    return null
  }
}

/** The workspace `.env`: a regular file at the root, or a linked worktree's link to the primary's `.env` (ENV D10). */
function workspaceFile(ws: Pick<Workspace, "root">): string {
  const root = fs.realpathSync(ws.root)
  const file = path.join(root, ".env")
  if (!lstat(file)?.isSymbolicLink()) return file
  const refuse = () =>
    new EnvRefusal(
      "symlink",
      ".env is a symlink — a symlinked file is never written; replace the link with a regular file first"
    )
  let checkout: ReturnType<typeof describeCheckout>
  try {
    checkout = describeCheckout(root)
  } catch {
    throw refuse()
  }
  const to = real(file)
  const primary = real(path.join(checkout.primary, ".env"))
  if (checkout.kind !== "linked" || !to || !primary || to !== primary || lstat(to)?.isSymbolicLink()) throw refuse()
  return to
}

/** The user file: never a symlink; its folder may not exist yet. */
function userFile(): string {
  const file = userEnvPath()
  if (lstat(file)?.isSymbolicLink())
    throw new EnvRefusal(
      "symlink",
      `the user file is a symlink (${file}) — it is never written through a link; replace the link with a regular file first`
    )
  // the real path of the nearest folder that exists, the rest joined on: the same answer before the
  // writer creates the folder and after, so its re-check before the rename agrees with the plan
  const { dir, rel } = existingAncestor(file)
  return path.join(real(dir) ?? dir, rel)
}

/**
 * The user file's folder must be owner-only, 0700 (cr-dt-012 h4): a looser folder this user owns is the
 * writer's to tighten; one another user owns is refused, and nothing is changed. Null when it may be
 * written into as it is, or after tightening; never a word of the file's contents.
 */
function folderRefusal(dir: string): string | null {
  if (process.platform === "win32") return null
  const st = lstat(dir)
  if (!st || !(st.mode & 0o077)) return null
  if (typeof process.getuid === "function" && st.uid === process.getuid()) return null
  return `the user file's folder can be read by group or others and belongs to another user — it must be 0700, owner-only (chmod 700 ${dir}); nothing written`
}

/**
 * Make the user file's folder owner-only before a write into it: created 0700 when it is missing,
 * tightened to 0700 when this user owns it and it is looser, refused (`folder-mode`, exit 1) when
 * another user owns it.
 */
export function ownerOnlyFolder(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform === "win32") return
  const refusal = folderRefusal(dir)
  if (refusal) throw new EnvRefusal("folder-mode", refusal)
  if (fs.statSync(dir).mode & 0o077) fs.chmodSync(dir, 0o700)
}

/** The nearest folder of `p` that exists, and `p` relative to it — what git is asked about. */
function existingAncestor(p: string): { dir: string; rel: string } {
  let dir = path.dirname(p)
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir)
  return { dir, rel: path.relative(dir, p) }
}

/**
 * THE resolver of an env write's target (cr-dt-012, ENV D5, D10, D11): the plan, the judge, the
 * fingerprint, the leftover-temp sweep, `gitExposure` and the write all take their file from it, so a
 * worktree's link resolves once, and the same way everywhere. A symlink it does not accept throws.
 */
export function envTarget(ws: Pick<Workspace, "root">, layer: "workspace" | "user"): EnvTarget {
  const resolve = () => (layer === "workspace" ? workspaceFile(ws) : userFile())
  const file = resolve()
  const display = ENV_DISPLAY[layer]
  const exposure: EnvTarget["exposure"] = () => {
    const { dir, rel } = existingAncestor(file)
    const g = gitExposure(dir, rel)
    if (!g.safe)
      return {
        safe: false,
        code: "exposed",
        reason: layer === "workspace" ? g.reason : `the user file: ${g.reason}`,
      }
    if (layer === "user" && process.platform !== "win32") {
      const folder = folderRefusal(path.dirname(file))
      if (folder) return { safe: false, code: "folder-mode", reason: folder }
      const st = lstat(file)
      if (st && st.mode & 0o077)
        return {
          safe: false,
          code: "mode",
          reason: `the user file can be read by group or others — chmod 600 ${file}`,
        }
    }
    return { safe: true }
  }
  return { layer, real: file, display, exposure, recheck: resolve }
}

/** One of the user file's three conditions `dt doctor` warns about (ENV D11): never its contents. */
export interface UserFileCondition {
  code: "symlink" | "exposed" | "mode"
  reason: string
  fix: string
}

/**
 * Each condition that makes the writer refuse the user file — a symlink, a place git could commit it, a mode
 * group or others can read — all of them, where the writer stops at the first — and where it is, `~` as
 * `tilde` writes it, marked "(none yet)" before the first write.
 */
export function userFileConditions(tilde: (p: string) => string = p => p): {
  where: string
  conditions: UserFileCondition[]
} {
  const file = userEnvPath()
  const st = lstat(file)
  const out: UserFileCondition[] = []
  if (st?.isSymbolicLink())
    out.push({
      code: "symlink",
      reason: "a symlink — dt env and dt setup never write through it",
      fix: `replace the link with a regular file at ${tilde(file)}`,
    })
  const { dir, rel } = existingAncestor(file)
  const g = gitExposure(dir, rel)
  if (!g.safe)
    out.push({
      code: "exposed",
      reason: g.reason ?? "git could commit it",
      fix: "move the folder out of the repository",
    })
  if (st && !st.isSymbolicLink() && process.platform !== "win32" && st.mode & 0o077)
    out.push({
      code: "mode",
      reason: `readable by group or others (mode ${(st.mode & 0o777).toString(8)})`,
      fix: `chmod 600 ${tilde(file)}`,
    })
  return { where: `${tilde(file)}${st ? "" : " (none yet)"}`, conditions: out }
}

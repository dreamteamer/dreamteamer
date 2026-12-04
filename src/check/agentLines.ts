import fs from "node:fs"
import path from "node:path"
import { load } from "../lib/yaml.ts"
import { MODULE_LINE_CAP, SKILL_DESCRIPTION_CAP, flatLength } from "../record/collectionLine.ts"
import { readManifest, runtimeDir } from "../runtime/runtime.ts"

/**
 * The two caps on what every harness reads at session start besides the listing's collection lines:
 * a module's one line and a skill's description. A source of the workspace's OWN over a cap is a
 * violation naming the file to edit; one an installed package (or the engine) ships is a warning naming
 * the package, because the user cannot shorten it — updating the package does — and an upgrade must
 * not turn a workspace red on sources that are not its own.
 */
export function agentLineFindings(root: string): { violations: { file: string; msg: string }[]; warnings: string[] } {
  const violations: { file: string; msg: string }[] = []
  const warnings: string[] = []
  const manifest = readManifest(root)
  if (!manifest) return { violations, warnings }
  const RUNTIME = runtimeDir(root)
  const installed = (p: string): boolean => /^(node_modules|git_modules)\//.test(p)
  const packageOf = (p: string): string => {
    const seg = p.split("/")
    return seg[1]?.startsWith("@") ? `${seg[1]}/${seg[2]}` : (seg[1] ?? p)
  }

  const modDir = path.join(RUNTIME, "modules")
  for (const f of fs.existsSync(modDir) ? fs.readdirSync(modDir).sort() : []) {
    if (!f.endsWith(".module.yaml")) continue
    let m: { name?: string; description?: string; location?: string; path?: string }
    try {
      m = load(fs.readFileSync(path.join(modDir, f), "utf8")) ?? {}
    } catch {
      continue
    }
    const n = flatLength(m.description)
    if (n <= MODULE_LINE_CAP) continue
    const id = f.replace(/\.module\.yaml$/, "")
    const what = `module "${id}": its description is ${n} characters, over ${MODULE_LINE_CAP} — it is the module's one line in every agent file`
    if (m.location === "node_modules") warnings.push(`⚠ ${what}. Shipped by ${m.name ?? id}: update it.`)
    else {
      const pkg = path.posix.join(!m.path || m.path === "." ? "" : m.path, "package.json")
      violations.push({
        file: pkg,
        msg: `${what}. Shorten dreamteamer.description in ${pkg} to what the module is for.`,
      })
    }
  }

  for (const [rt, entry] of Object.entries(manifest.entries ?? {})) {
    const s = /^skills\/([^/]+)\/SKILL\.md$/.exec(rt)
    if (!s) continue
    let fm: { description?: unknown; when_to_use?: unknown }
    try {
      const text = fs.readFileSync(path.join(RUNTIME, rt), "utf8")
      fm = load(/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "") ?? {}
    } catch {
      continue
    }
    const n = flatLength(fm.description, fm.when_to_use)
    if (n <= SKILL_DESCRIPTION_CAP) continue
    const src = entry.sources?.[0]?.path ?? rt
    const what = `skill "${s[1]}": its description is ${n} characters, over ${SKILL_DESCRIPTION_CAP} — every harness lists it at session start, and a long one crowds others out of the listing`
    if (installed(src)) warnings.push(`⚠ ${what}. Shipped by ${packageOf(src)}: update it.`)
    else
      violations.push({
        file: src,
        msg: `${what}. Say what the skill is for, then "Use when" and the words a request would contain.`,
      })
  }
  return { violations, warnings }
}

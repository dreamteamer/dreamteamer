import fs from "node:fs"
import path from "node:path"
import { isInternal, moduleOf, overlaidByOf } from "../../record/descriptor.ts"
import { idFromRecordPath } from "../../record/idFromRecordPath.ts"
import { storageOf } from "../../record/storageOf.ts"
import { load } from "../../lib/yaml.ts"
import type { Descriptor, Entry } from "../../types.ts"
import type { ModuleRow } from "./types.ts"

/**
 * The collections the listing NAMES instead of giving a line: every module that defines or overlays one
 * is an installed package, its records are files in a folder of this workspace's own repository, and
 * that folder holds no record. A collection of the workspace's own (or one it overlays) always keeps its
 * line — the operator wrote it to be used, and a fresh workspace's starter collection is empty by
 * definition — and so does one whose emptiness this machine cannot read the same way every other does:
 * runtime storage, records placed under a parent's folder, an env-pointed or external root, another
 * repository.
 *
 * ⚠ This reads `data/`, which the listing otherwise never does, so the root files no longer diff only
 * when the schema changes: a collection's first record brings its line back on the next compile. That is
 * once per collection, and the root files are gitignored build output, so it dirties nothing tracked.
 * The walk stops at the first record.
 */
export function emptyPackageCollections(root: string, entries: Map<string, Entry>, modules: ModuleRow[]): Set<string> {
  const installed = new Set(modules.filter(m => m.location === "node_modules").map(m => m.id))
  const out = new Set<string>()
  for (const [rt, e] of entries) {
    if (!/^collections\/.+\.collection\.yaml$/.test(rt)) continue
    let d: Descriptor
    try {
      d = load<Descriptor | null>(e.bytes.toString("utf8")) ?? ({} as Descriptor)
    } catch {
      continue
    }
    const owners = [moduleOf(d) ?? "", ...overlaidByOf(d)]
    // a system collection is on the system line whatever it holds
    if (!d.name || isInternal(d) || !owners.every(m => installed.has(m))) continue
    const s = storageOf(d)
    if (s.runtime || s.under || s.external || s.unavailable || s.repo !== "." || !s.path) continue
    const dir = path.resolve(root, s.path)
    if (path.relative(root, dir).startsWith("..")) continue
    if (!holdsRecord(d, dir, dir)) out.add(d.name)
  }
  return out
}

function holdsRecord(d: Descriptor, base: string, dir: string): boolean {
  if (!fs.existsSync(dir)) return false
  const s = storageOf(d)
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith(".")) continue
    const p = path.join(dir, name)
    const stat = fs.statSync(p)
    if (s.shape === "folder" && stat.isDirectory() && fs.existsSync(path.join(p, s.entry ?? "SKILL.md"))) return true
    if (stat.isFile() && idFromRecordPath(d, path.relative(base, p)) !== null) return true
    if (stat.isDirectory() && holdsRecord(d, base, p)) return true
  }
  return false
}

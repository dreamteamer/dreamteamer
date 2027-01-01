import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { appendMissing } from "../appendMissing.ts"
import { tryGit } from "./tryGit.ts"
import { storageOf } from "../../record/storageOf.ts"
import { loadDescriptors } from "../../runtime/loadDescriptors.ts"
import type { Descriptor, DoctorRow } from "../../types.ts"

// A row file merges by row through `dt merge-file`: the repository's `.gitattributes` names the files,
// the clone's LOCAL config names the command — by absolute paths, so neither `node` nor `dt` need be on
// PATH. A linked worktree shares its clone's config, and a module-owned repository has its own.
const KEY = "merge.dreamteamer-rows.driver"
const BIN = fileURLToPath(new URL("../../../bin/dreamteamer.js", import.meta.url))
const quote = (p: string): string => `'${p.replaceAll("'", `'\\''`)}'`
const live = (v: string | null): boolean => {
  const paths = [...(v ?? "").matchAll(/'((?:[^']|'\\'')*)'/g)].slice(0, 2).map(m => m[1].replaceAll(`'\\''`, "'"))
  return paths.length === 2 && paths.every(p => fs.existsSync(p))
}

/** Each row collection kept in a git repository here: its folder, that repository, its attributes line. */
export function rowHomes(root: string, ds: Iterable<Descriptor>): { dir: string; repo: string; line: string }[] {
  return [...ds].flatMap(d => {
    const s = storageOf(d)
    const [repo, dir] = [path.resolve(root, s.repo), path.resolve(root, s.path)]
    if (s.format !== "csv" || s.external || s.unavailable || s.runtime || !fs.existsSync(path.join(repo, ".git")))
      return []
    const glob = path.relative(repo, dir).split(path.sep).join("/")
    return [{ dir, repo, line: `${glob}/**/*.${s.suffix}.csv merge=dreamteamer-rows` }]
  })
}

/** Append each missing line to its repository's `.gitattributes`, as compile keeps `.gitignore`; the files changed. */
export function ensureRowsAttributes(root: string, ds: Iterable<Descriptor>): string[] {
  const changed = new Set<string>()
  for (const { repo, line } of rowHomes(root, ds)) {
    const f = path.join(repo, ".gitattributes")
    if (fs.existsSync(f) && fs.readFileSync(f, "utf8").split("\n").includes(line)) continue
    appendMissing(f, line)
    changed.add(path.relative(root, f))
  }
  return [...changed]
}

const compiled = (root: string): Descriptor[] => {
  try {
    return [...(loadDescriptors(root)?.values() ?? [])]
  } catch {
    return [] // a runtime an older engine wrote: compile says so
  }
}
const reposOf = (root: string): string[] => [...new Set(rowHomes(root, compiled(root)).map(h => h.repo))]

/**
 * `dt install`: the attributes, and the driver in each owning repository's local config. An entry whose
 * two paths exist is left alone — a linked worktree shares it and must not repoint it; one naming a path
 * that is gone is rewritten. The repositories registered.
 */
export function installRowsMerge(root: string): string[] {
  ensureRowsAttributes(root, compiled(root))
  const done = reposOf(root).filter(repo => !live(tryGit(repo, ["config", "--local", "--get", KEY])))
  for (const repo of done) {
    const set = (k: string, v: string): Buffer => execFileSync("git", ["config", "--local", k, v], { cwd: repo })
    set("merge.dreamteamer-rows.name", "dreamteamer row files, merged by row")
    set(KEY, `${quote(process.execPath)} ${quote(BIN)} merge-file %O %A %B`)
  }
  return done.map(repo => path.relative(root, repo) || ".")
}

/** `dt doctor`'s rows: a repository with no live driver entry, and each leftover temp file with its `rm`. Writes nothing. */
export function rowsMergeRows(root: string): DoctorRow[] {
  const rows = reposOf(root).map((repo): DoctorRow => {
    const v = tryGit(repo, ["config", "--local", "--get", KEY])
    const label = `merge driver (${path.relative(root, repo) || "."})`
    if (live(v)) return { label, state: "ok", detail: "registered" }
    const detail = v ? "its entry names a path that no longer exists" : "not registered — git merges row files by line"
    return { label, state: "warn", detail, fix: "dt install" }
  })
  for (const { dir } of rowHomes(root, compiled(root)))
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String) : [])
      if (/^\..+\.csv\.tmp-\d+$/.test(path.basename(f)))
        rows.push({ label: "leftover temp file", state: "warn", detail: f, fix: `rm ${quote(path.join(dir, f))}` })
  return rows
}

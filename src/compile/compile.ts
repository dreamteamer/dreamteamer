import path from "node:path"
import fs from "node:fs"
import { execFileSync } from "node:child_process"
import { fieldsOf, targetsOf, withAuthoredFields } from "../record/descriptor.ts"
import { displayOf } from "../record/displayOf.ts"
import { ensureEditorRecommendation } from "./ensureEditorRecommendation.ts"
import { ensureEnvExample } from "./lib/ensureEnvExample.ts"
import { namespaceProblems } from "./lib/namespaceProblems.ts"
import { normalizeNamespaces } from "../record/normalizeNamespaces.ts"
import { ENV_DISPLAY, layeredEnv } from "../workspace/layeredEnv.ts"
import { unrenderedNames } from "../setup/lib/secretKeys.ts"
import { manifestKeys, manifestNames } from "../setup/lib/manifestKeys.ts"
import { placedRecords } from "../record/placedRecords.ts"
import { storageOf } from "../record/storageOf.ts"
import { slug } from "../record/template.ts"
import { unqualifiedProblems } from "./lib/unqualifiedProblems.ts"
import { walk } from "../lib/walk.ts"
import { ensureGitignored } from "./lib/ensureGitignored.ts"
import { dump, load } from "../lib/yaml.ts"
import { loadDescriptors as loadCompiledDescriptors } from "../runtime/loadDescriptors.ts"
import { engineId, engineVersion, readManifest, runtimeDir } from "../runtime/runtime.ts"
import { DERIVED_KINDS, STALE_RUNTIME } from "../runtime/consts.ts"
import type {
  AuthoredDescriptor,
  Descriptor,
  DreamteamerBlock,
  Entry,
  Field,
  LoadedExtension,
  PackageJson,
  Workspace,
} from "../types.ts"
import { KINDS } from "./consts.ts"
import { setupItemErrors, type ItemPackage, type ItemSource } from "./lib/setupItemErrors.ts"
import { MANIFEST_KEYS, SCRIPT_NAME } from "./consts.ts"
import { bindingErrors } from "./lib/bindingErrors.ts"
import { compileCollections } from "./lib/compileCollections.ts"
import { ensureRowsAttributes } from "../lib/git/rowsMerge.ts"
import { discoverModules } from "../workspace/discoverModules.ts"
import { excludedFromKind } from "../extensions/extensions.ts"
import { BEGIN, END, INSTRUCTIONS_BEGIN, INSTRUCTIONS_END, LISTING_BEGIN, LISTING_END } from "./consts.ts"
import { overlayView } from "./lib/overlayView.ts"
import { overlayOrder } from "./lib/mergeOverlays.ts"
import { renderContributions } from "./lib/renderContributions.ts"
import { repoRootOf } from "../lib/git/repoRootOf.ts"
import { runHarnessAdapters } from "./lib/runHarnessAdapters.ts"
import { satisfies } from "../lib/npm/satisfies.ts"
import { EXACT } from "../lib/npm/exact.ts"
import { kindDir } from "./kindDir.ts"
import { stagedKindDir } from "./stagedKindDir.ts"
import { sha256 } from "./sha256.ts"
import { toPosix } from "./toPosix.ts"
// each lives in its own file so a caller that needs only it — `staleness`, which every record verb
// reaches through warnIfStale — does not load the compiler; re-exported for the existing importers
export { kindDir, sha256, toPosix }
export { warnIfStale } from "./warnIfStale.ts"
import type { CompiledCollection, DescriptorSource } from "./types.ts"
import type { ModuleSource } from "../workspace/types.ts"
import { v1ManifestRefusal } from "./v1ManifestRefusal.ts"
import { v1Refusal } from "./v1Refusal.ts"
import { viewDisplay } from "./lib/viewDisplay.ts"
import { viewErrors } from "./lib/viewErrors.ts"
import { CHANNEL_LABEL, INSTRUCTIONS_SOURCE } from "./consts.ts"

/** One runtime file being compiled: its sources and bytes, and for a merged ui-view who overlaid it. */
interface CompileEntry extends Entry {
  module?: string
  overlaidBy?: string[]
}

/** Any module source as parsed: the keys compile reads before it knows the kind, the rest open. */
interface SourceDoc {
  name?: string
  overlay?: boolean
  description?: string
  collection?: string
  command?: string
  skills?: string[]
  [k: string]: unknown
}

/**
 * Identifier → display label: `finance-accounts` → "Finance Accounts".
 *
 * The ONE derivation of a label from an id. compile resolves it INTO the descriptor so that no
 * surface re-implements it — the same lesson as `storage.base`, which lived as a re-derived path
 * test in five places before it became a field. An authored `title` always wins over this.
 *
 * `/` is a separator because a collection id may contain one (`titles.ts` splits routes on that
 * assumption). Field names cannot, which is why the extension's browser-side copy of this rule
 * (`webview/src/lib/format-title.ts`, which cannot import node code) stays byte-compatible for the
 * only comparison that matters — the round-trip guard in schema-ops.js.
 */
function titleCase(id: string): string {
  return String(id)
    .split(/[_\-\s/]+/)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

const FOLDER_KINDS = new Set(["skills"])

// folder-shape entities: copy the whole record folder

/** Every contributed kind of the workspace's loaded extensions, as `{ kind, exclude, extension }`. */
const contributedKinds = (ws: Workspace): LoadedExtension["sourceKinds"] =>
  (ws.extensions ?? []).flatMap(e => e.sourceKinds ?? [])

/** Built-in kinds, then contributed ones. */
export const kindsOf = (ws: Workspace): string[] => [...KINDS, ...contributedKinds(ws).map(k => k.kind)]

// DERIVED_KINDS (projected, not staged) lives in runtime.js — the boundary both halves read. Not in
// KINDS on purpose: a module folder named `modules/` would be nonsense, and `isSystem` below keys
// off KINDS to decide `storage.base`, so a `modules` collection landing on `base: workspace` would
// point the store at the SOURCE directory and read every module folder as a record.

function bothLayouts(root: string, kind: string): boolean {
  return fs.existsSync(path.join(root, kind)) && fs.existsSync(path.join(root, "system", kind))
}

/**
 * Folders a module may hold that are not sources. With kinds at the module root, "not a kind" can no
 * longer mean "ignore it" — that is precisely how a kind the engine stopped knowing (`workflows`,
 * removed 2026-07-31) sat in a module for two days while compile reported ✔ and a README described a
 * pipeline nothing read (decision 156).
 *
 * So the root is ENUMERATED and an unrecognised folder is an ERROR. This list covers what a package
 * generically contains; anything else the module declares in its own package.json
 * (`dreamteamer.ignore`). That is real per-module variance — `services` has `dashboard/`, `agentlog`
 * has `data/` — not a layout knob every module would set identically.
 */
/**
 * `bin/*` files of a module root, module-relative and sorted — dotfiles and subfolders (lib/,
 * parsers/) excluded. Empty when there is no bin/.
 */
function binEntries(moduleRoot: string): string[] {
  const dir = path.join(moduleRoot, "bin")
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isFile() && !e.name.startsWith("."))
    .map(e => `bin/${e.name}`)
    .sort()
}

const NON_SOURCE_DIRS = new Set([
  "node_modules",
  "data",
  "state",
  "media",
  "bin",
  "src",
  "lib",
  "scripts",
  "ui",
  "studio", // the module's UI bundle — 'studio' is the pre-archive name, kept as a fallback
  "docs",
  "dist",
  "build",
  "test",
  "tests",
  "coverage",
  "system", // 'system': the pre-flatten layout
])

/**
 * Unrecognised source-root folders in a module, or [] for the workspace root (a vault legitimately
 * holds arbitrary directories — this gate is about PACKAGES, whose folders all mean something).
 *
 * ⚠ `system/` is enumerated TOO, under the same rule. It is in NON_SOURCE_DIRS so the root pass
 * waves it through, and that waved through everything BELOW it — so `system/gizmos/probe.gizmo.yaml`
 * compiled ✔ in silence while the identical folder at the module root hard-errored. That is exactly
 * the decision-156 shape the root gate exists to prevent, surviving one level down: `kindDir` still
 * reads `system/<kind>` as the pre-flatten fallback, so a kind the engine stopped knowing is just as
 * invisible there as it ever was at the root, and the half-migrated module is the likeliest place
 * for one to be. Known kinds under `system/` keep compiling — the fallback is deliberate and stays
 * (CLAUDE.md); only UNKNOWN folders become errors, and `dreamteamer.ignore` excuses them in both
 * places with one entry.
 */
function strayKindDirs(source: ModuleSource, wsRoot: string, declaredIgnore: string[], kinds: string[]): string[] {
  if (path.resolve(source.root) === path.resolve(wsRoot)) return []
  const allow = new Set([...kinds, ...NON_SOURCE_DIRS, ...declaredIgnore])
  const dirsIn = (dir: string, prefix = ""): string[] =>
    (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [])
      .filter(e => e.isDirectory() && !e.name.startsWith(".") && !allow.has(e.name))
      .map(e => `${prefix}${e.name}`)
  return [
    ...dirsIn(source.root),
    // The SAME allow set one level down — a generic package folder reads the same wherever the
    // module put it, and one `ignore` entry covers both spellings rather than two.
    ...dirsIn(path.join(source.root, "system"), "system/"),
  ].sort()
}

/** A manifest path that stays inside its package: relative, non-empty, no `..` segment. */
function insidePackage(p: unknown): p is string {
  return (
    typeof p === "string" && !!p && !path.isAbsolute(p) && !path.posix.isAbsolute(p) && !p.split(/[\\/]/).includes("..")
  )
}

/** A module's record id: its package name with the npm scope stripped, so `@dreamteamer/crm` is `crm`. */
export const moduleIdOf = (n: string): string => slug(String(n).replace(/^@[^/]+\//, ""))

/**
 * A module's `location` — the folder its sources sit in. `root` is the classic layout, where the
 * workspace's own sources are at its root rather than under `modules/<id>/`; discovery reports that
 * as the `inline` channel with `root === '.'`, which is the one case the label table cannot see.
 */
export const locationOf = (source: ModuleSource, wsRoot: string): string =>
  path.resolve(source.root) === path.resolve(wsRoot) ? "root" : (CHANNEL_LABEL[source.channel] ?? source.channel)

// A module with `owns-data: true` keeps its records BESIDE ITSELF rather than in the
// workspace's data/. The descriptor still says `data/<collection>`; compile is what turns
// that into a path, so the module never names its host.

/**
 * Why a module could NOT hold records, or null when it can. Decided from the CHANNEL, never
 * by asking git — compile shells out to git nowhere and must keep working in a freshly-`init`ed
 * directory that is not a repo yet. Asked by the module flag and by a descriptor's `storage.owner`
 * alike, so an npm module shipping an owned collection fails the same way.
 */
function unownableBecause(source: ModuleSource): string | null {
  if (source.channel === "npm")
    return `module "${source.name}" is installed under node_modules/ — that path is never committed, so its records could not be saved. Vendor it into modules/.`
  return null
}

/**
 * modules whose collections default to `storage.owner: module` (`owns_data: true`), by module
 * name → {root, channel}. Records that could never be committed are a compile ERROR, not a silent zero.
 */
function dataOwningModules(
  sources: ModuleSource[],
  fail: (msg: string) => never
): Map<string, { root: string; channel: string }> {
  const owners = new Map<string, { root: string; channel: string }>()
  for (const s of sources) {
    let mpkg: PackageJson
    try {
      mpkg = JSON.parse(fs.readFileSync(path.join(s.root, "package.json"), "utf8"))
    } catch {
      continue
    }
    const flag = mpkg.dreamteamer?.owns_data
    if (flag === undefined || flag === false) continue
    if (flag !== true) fail(`module "${s.name}": "owns_data" must be true or false (got ${JSON.stringify(flag)})`)
    const why = unownableBecause(s)
    if (why) fail(`module "${s.name}" sets owns_data, but ${why}`)
    owners.set(s.name, { root: s.root, channel: s.channel })
  }
  return owners
}

function shadowWarning({ name, winner, loser }: { name: string; winner: string; loser: string }): string {
  return `⚠ module ${name}: ${CHANNEL_LABEL[winner]} copy shadows ${CHANNEL_LABEL[loser]} copy`
}

export function compile(ws: Workspace): 0 {
  const { root, pkg } = ws
  const extensions = ws.extensions ?? []
  const contributed = contributedKinds(ws)
  const kinds = kindsOf(ws)
  const RUNTIME = runtimeDir(root)
  // read BEFORE anything below replaces the runtime: an extension's analysis compares against it,
  // and the harness pass prunes what it listed
  const prevManifest = readManifest(root)
  const config = pkg.dreamteamer ?? {}
  const harnesses = config.harnesses ?? ["claude-code"]
  // workspace-relative and POSIX on every OS: these paths are stored (manifest sources, module
  // records, storage paths) and compared with `/`-joined prefixes — see addEntry
  const rel = (p: string): string => toPosix(path.relative(root, p))

  /**
   * ⚠ YAML, WITH THE FILE IN THE MESSAGE. js-yaml reports `line:column` and a snippet and never a
   * path, so one stray tab in a workspace of a hundred sources was an mtime bisect. Every parse of
   * a MODULE SOURCE goes through here; the projected records compile dumps itself do not need it.
   */
  const loadSource = (text: string, srcPath: string): SourceDoc | null => {
    try {
      return load<SourceDoc | null>(text)
    } catch (e) {
      return fail(`${srcPath}: ${e.message}`)
    }
  }

  /**
   * An EMPTY source is never intentional, and every reader indexes straight into what it parses.
   * The collection case died with a bare "Cannot read properties of undefined" naming no file; a
   * 0-byte ui-view was worse — compile said ✔ and `check` caught it one gate later, naming the
   * COMPILED artifact under `.dreamteamer/`, which nobody can edit and the next compile overwrites.
   * Refuse here, the last layer that still knows which module file the bytes came from.
   * ⚠ ENTITY FILES ONLY. A skill is a FOLDER: its `SKILL.md` is the entity and is covered, while a
   * placeholder under `references/` is the author's business, not the compiler's.
   */
  const refuseEmptySource = (srcPath: string): void => {
    if (fs.readFileSync(srcPath, "utf8").trim() === "") {
      fail(`${rel(srcPath)}: source is empty — there is nothing to compile. Delete the file, or write one.`)
    }
  }

  // discover sources: channel modules then the workspace's own
  const { modules: discovered, shadows, disabledModules } = discoverModules(root, pkg)
  for (const s of shadows) console.warn(shadowWarning(s))
  const sources = [...discovered]
  // workspace-owned sources: either at the root (classic layout) or in the designated
  // workspace module under modules/ (config `workspace-module` — "the workspace is itself a
  // module", made literal). when the key is set the root is NOT read, so the two layouts can
  // never fork — and a stray source folder up there is a loud error rather than a silent drop.
  if (!config.workspace_module) {
    sources.push({ name: pkg.name, root, channel: "inline" })
  } else {
    const strays = []
    if (fs.existsSync(path.join(root, "system")) && [...walk(path.join(root, "system"))].length) strays.push("system/")
    for (const kind of kinds) {
      const dir = path.join(root, kind)
      if (fs.existsSync(dir) && [...walk(dir)].length) strays.push(`${kind}/`)
    }
    if (strays.length) {
      fail(
        `the workspace root contains sources (${strays.join(", ")}) but workspace_module="${config.workspace_module}" is set — they would be silently ignored.\n  move them into modules/${config.workspace_module}/ (decision 22).`
      )
    }
  }

  // engine floors: a module whose `dreamteamer.engine` excludes this engine is REFUSED whole —
  // none of its content compiles, since it may use what this engine cannot read; the rest does
  const engineVer = engineVersion()
  const refused = new Map() // module name -> the range it declares
  for (const source of [...sources]) {
    if (source.root === root) continue
    let range
    try {
      range = JSON.parse(fs.readFileSync(path.join(source.root, "package.json"), "utf8")).dreamteamer?.engine
    } catch {
      continue
    }
    if (!range || satisfies(engineVer, range) !== false) continue
    refused.set(source.name, range)
    sources.splice(sources.indexOf(source), 1)
    console.warn(
      `✖ module ${source.name} needs engine "${range}" — this is ${engineVer}, so none of its content is compiled. Upgrade dreamteamer, or disable the module.`
    )
  }

  // module package pass: env declarations; a missing secret warns, never fails
  // A module's record id: the npm scope stripped, so `@dreamteamer/crm` reads as `crm` — which is
  // what every message in this engine already calls it. Defined HERE, above the namespace pass,
  // because a namespace error has to name the module by the id the fix is typed with.
  const moduleId = moduleIdOf
  const channelOf = new Map(sources.map(s => [s.name, s.channel]))
  const declaredEnv = new Map<string, string[]>() // env key -> [module names]
  const requestedVars = new Map<string, string[]>() // var a module READS through ${env:…} -> [module names]
  const envMeta = new Map<string, { description?: string; example?: string }>() // env key or var -> { description, example } — the first module to say wins
  const moduleIgnores = new Map<string, string[]>() // module name -> non-source folders it declares (strayKindDirs)
  const moduleDeps = new Map<string, string[]>() // module name -> [module names]      — HARD, must be acyclic
  const modulePeers = new Map<string, string[]>() // module name -> [collection names]  — SOFT, cannot cycle
  const moduleNamespaces = new Map<string, string[]>() // module name -> [namespaces it DECLARES] (§8, option A)
  const moduleVersions = new Map<string, string>() // module name -> its package.json version
  const moduleFloors = new Map<string, Record<string, string>>() // module name -> npm `peerDependencies` — a version floor on a sibling module
  const modulePresets = new Map<string, Record<string, string>>() // module preset name -> { member name: exact version } (CR-dt-008)
  const items: ItemSource[] = [] // every package's setup items, as authored
  const builtItems = new Map<string, Record<string, unknown>>() // id -> the record compile builds from every declaration
  const itemPackages: ItemPackage[] = [] // every package's name, short id, version and manifest keys
  // per key: true while every item declaring it is optional with a default — only then never "missing from .env"
  const quietKeys = new Map<string, boolean>()
  // every declaration of a key that states its scope or secret (cr-dt-012): an item, a module's or the
  // workspace's object entry — two that disagree are refused below, naming both
  const envDecls = new Map<string, { from: string; scope?: unknown; secret?: unknown }[]>()
  const declareOnce = (k: string, from: string, d: { scope?: unknown; secret?: unknown }): void => {
    if (d.scope === undefined && d.secret === undefined) return
    if (!envDecls.has(k)) envDecls.set(k, [])
    envDecls.get(k).push({ from, scope: d.scope, secret: d.secret })
  }
  const moduleLocalAssets = [] // {rel, owner, base} — validated with the workspace's own, below
  // the package.json `dreamteamer` block is a closed set of snake_case keys, the workspace's and
  // every module's alike — a key outside it is a typo or a spelling this engine does not read
  const refuseUnknownKeys = (block: DreamteamerBlock | null | undefined, where: string): void => {
    // git modules were removed: an empty map (what `init` used to seed) is only a stale key, a populated
    // one is a workspace whose modules would silently stop compiling
    if (block?.git_modules !== undefined) {
      if (Object.keys(block.git_modules ?? {}).length)
        fail(
          `${where}: dreamteamer.git_modules is no longer read — git modules were removed from the engine. Vendor each module into modules/<id> or install it from npm, then delete the key.`
        )
      console.warn(`⚠ ${where}: dreamteamer.git_modules is no longer read — delete the empty key`)
    }
    const bad = Object.keys(block ?? {}).filter(k => k !== "git_modules" && !MANIFEST_KEYS.includes(k))
    // a kebab-case spelling of a key this engine reads is the v1 manifest: the converter rewrites it
    const v1 = v1ManifestRefusal(block, where)
    if (v1) fail(v1)
    if (bad.length)
      fail(`${where}: unknown dreamteamer key(s) ${bad.join(", ")} — the keys are ${MANIFEST_KEYS.join(" · ")}`)
  }
  refuseUnknownKeys(config, "package.json")
  const moduleOnly = ["preset", "nav", "skills", "scripts"].filter(k => config[k] !== undefined)
  if (moduleOnly.length)
    fail(
      `package.json: dreamteamer.${moduleOnly.join(" and dreamteamer.")} belong${moduleOnly.length === 1 ? "s" : ""} to a module package, not the workspace — the workspace's own module is modules/${config.workspace_module ?? "default"}`
    )
  for (const source of sources) {
    let mpkg
    try {
      mpkg = JSON.parse(fs.readFileSync(path.join(source.root, "package.json"), "utf8"))
    } catch {
      continue
    }
    if (source.root !== root && mpkg.dreamteamer)
      refuseUnknownKeys(mpkg.dreamteamer, rel(path.join(source.root, "package.json")))
    const ignore = mpkg.dreamteamer?.ignore
    if (ignore !== undefined) {
      if (!Array.isArray(ignore))
        fail(`module "${source.name}": "ignore" must be a list of folder names (got ${JSON.stringify(ignore)})`)
      moduleIgnores.set(source.name, ignore.map(String))
    }
    // npm's TERMINOLOGY, deliberately not npm's namespace: these live under `dreamteamer` so
    // npm's own resolver never tries to fetch an inline or git-channel module.
    for (const [key, sink] of [
      ["dependencies", moduleDeps],
      ["peer_collections", modulePeers],
    ] as const) {
      const decl = mpkg.dreamteamer?.[key]
      if (decl === undefined) continue
      if (!Array.isArray(decl) || decl.some(v => typeof v !== "string")) {
        fail(
          `module "${source.name}": dreamteamer.${key} must be a list of ${key === "dependencies" ? "module names" : "collection names"} (got ${JSON.stringify(decl)})`
        )
      }
      sink.set(source.name, decl)
    }
    // §8: A MODULE DECLARES THE NAMESPACES IT OWNS. Reversed from "the workspace only, never a
    // module", whose real reason (a module could rename where another module's records live) is
    // kept by the single-owner rule and the use-requires-dependency rule below — while the rule it
    // replaces made decision 130's own acceptance test unpassable for any namespaced module.
    const ns = mpkg.dreamteamer?.namespaces
    if (ns !== undefined) {
      if (!Array.isArray(ns) || ns.some(v => typeof v !== "string")) {
        fail(
          `module "${source.name}": dreamteamer.namespaces must be a list of namespace names (got ${JSON.stringify(ns)})`
        )
      }
      moduleNamespaces.set(source.name, ns)
    }
    // A MODULE PRESET (CR-dt-008): `preset` maps member module names to EXACT versions — the set
    // `dt install` pins and `dt update` moves. It lists modules and ships no sources of its own.
    // `nav` names the package's nav fragment, a path inside the package.
    if (source.root !== root) {
      const preset = mpkg.dreamteamer?.preset
      if (preset !== undefined) {
        if (!preset || typeof preset !== "object" || Array.isArray(preset))
          fail(
            `module "${source.name}": dreamteamer.preset must map module names to exact versions (got ${JSON.stringify(preset)})`
          )
        for (const [member, v] of Object.entries(preset)) {
          if (typeof v !== "string" || !EXACT.test(v))
            fail(
              `module "${source.name}": dreamteamer.preset["${member}"] must be an exact version (got ${JSON.stringify(v)})`
            )
        }
        // every folder compile would read from a package: the kind folders (an extension's kinds
        // too), a modules/ bundle, and a UI bundle (ui/, or its pre-archive name studio/)
        const shipped = [...new Set([...KINDS, ...kinds]), "modules", "ui", "studio"].find(k =>
          fs.existsSync(
            k === "modules" || k === "ui" || k === "studio" ? path.join(source.root, k) : stagedKindDir(source.root, k)
          )
        )
        if (shipped) fail(`module "${source.name}": a module preset lists modules; it ships none (found ${shipped}/)`)
        modulePresets.set(source.name, preset)
      }
      const nav = mpkg.dreamteamer?.nav
      if (nav !== undefined && !insidePackage(nav)) {
        fail(
          `module "${source.name}": dreamteamer.nav must be a relative path inside the package (got ${JSON.stringify(nav)})`
        )
      }
      // `skills` names the BUILD folder the module's skills stage from (stagedKindDir). A clone or a
      // copy nobody built has none, and staging an absent folder would compile ✔ with every skill of
      // the module gone — the decision-156 shape — so a missing or empty one is refused, naming it.
      const skills = mpkg.dreamteamer?.skills
      if (skills !== undefined) {
        if (!insidePackage(skills))
          fail(
            `module "${source.name}": dreamteamer.skills must be a relative path inside the package — the folder its build writes the skills to, e.g. "dist/skills" (got ${JSON.stringify(skills)})`
          )
        const dir = path.join(source.root, skills)
        const held = fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? fs.readdirSync(dir) : null
        if (!held?.some(n => !n.startsWith(".")))
          fail(
            `module "${source.name}": dreamteamer.skills names ${rel(dir)}/, which is ${held ? "empty" : "missing"} — it is the module's build output. Run the module's build (\`npm run build\` in ${rel(source.root) || "."}), then compile again.`
          )
      }
      // `scripts` maps a NAME to a file of the package — what `dt run <module> <name>` runs. Its
      // shape is held here with the other keys; whether the file exists is `dt run`'s to say, since
      // nothing compile stages depends on it.
      const scripts = mpkg.dreamteamer?.scripts
      if (scripts !== undefined) {
        if (!scripts || typeof scripts !== "object" || Array.isArray(scripts))
          fail(
            `module "${source.name}": dreamteamer.scripts must map script names to files of the package, e.g. { "check-records": "dist/bin/check-records.js" } (got ${JSON.stringify(scripts)})`
          )
        for (const [name, file] of Object.entries(scripts)) {
          if (!SCRIPT_NAME.test(name))
            fail(
              `module "${source.name}": dreamteamer.scripts name "${name}" — a script name is lowercase letters, digits and single hyphens`
            )
          if (!insidePackage(file))
            fail(
              `module "${source.name}": dreamteamer.scripts["${name}"] must be a relative path inside the package (got ${JSON.stringify(file)})`
            )
        }
      }
    }
    if (source.root !== root) {
      moduleVersions.set(source.name, mpkg.version)
      if (mpkg.peerDependencies && typeof mpkg.peerDependencies === "object")
        moduleFloors.set(source.name, mpkg.peerDependencies)
    }
    const range = mpkg.dreamteamer?.engine
    if (range && satisfies(engineVer, range) === null)
      console.warn(
        `⚠ module ${source.name}: engine range "${range}" not understood by the built-in checker (see src/lib/npm/satisfies.ts) — not verified`
      )
    // `dreamteamer.env` (keys the module needs) and, in a module, `dreamteamer.vars` (the
    // `${env:…}` vars it reads): each entry a bare name or `{ name, description, example }`, so
    // `.env.example` says what a value looks like. A module only REQUESTS a var — the workspace's
    // own list is the allow-list, so a module can never add a key to what `dt resolve` renders.
    for (const key of source.root === root ? ["env"] : ["env", "vars"]) {
      const decl = mpkg.dreamteamer?.[key] ?? []
      const sink = key === "env" ? declaredEnv : requestedVars
      if (!Array.isArray(decl))
        fail(
          `module "${source.name}": dreamteamer.${key} must be a list of key names or { name, description, example } objects (got ${JSON.stringify(decl)})`
        )
      for (const entry of decl) {
        const k = typeof entry === "string" ? entry : entry?.name
        if (typeof k !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k))
          fail(
            `module "${source.name}": dreamteamer.${key} entry ${JSON.stringify(entry)} — a key is an identifier (A-Z, 0-9, _) as a string or as { name, description, example }`
          )
        if (!sink.has(k)) sink.set(k, [])
        sink.get(k).push(source.name)
        if (typeof entry === "object") declareOnce(k, `${source.name}'s dreamteamer.${key}`, entry)
        if (typeof entry === "object" && !envMeta.has(k))
          envMeta.set(k, {
            description: entry.description ? String(entry.description) : undefined,
            example: entry.example !== undefined ? String(entry.example) : undefined,
          })
      }
    }
    // setup items (cr-dt-011), read here so an env-var or path item's key joins the declared env — or,
    // with `reference: true`, the requested vars — before .env is read; their rules are checked below
    const keysOf = (k: string): string[] => manifestNames(mpkg.dreamteamer?.[k])
    itemPackages.push({
      name: source.name,
      id: moduleId(source.name),
      version: mpkg.version,
      env: keysOf("env"),
      vars: keysOf("vars"),
    })
    // the folder's old name ships nothing under this engine: refused by name, never compiled as nothing
    for (const old of [path.join(source.root, "env-setup-items"), path.join(source.root, "system", "env-setup-items")])
      if (fs.existsSync(old))
        fail(
          `module "${source.name}": ${rel(old)}/ is the old name of its setup items' folder — move each item to env-items/<id>.item.yaml (a key's id is the key in capitals, FILES_FOLDER; anything else a lowercase slug), drop its env field, and list env-items in the package's files`
        )
    const itemDir = kindDir(source.root, "env-items")
    for (const name of fs.existsSync(itemDir) ? fs.readdirSync(itemDir).sort() : []) {
      if (name.startsWith(".")) continue
      const file = rel(path.join(itemDir, name))
      const fields = loadSource(fs.readFileSync(path.join(itemDir, name), "utf8"), file) ?? {}
      items.push({ id: name.replace(/\.item\.yaml$/, ""), module: source.name, file, fields })
    }
    // Gathered here because mpkg is already parsed; refused below, next to the workspace's own
    // declaration. The classic layout pushes the ROOT itself as an inline source, whose
    // package.json IS `config` — reading it here too would report every workspace-level
    // declaration twice, under the wrong owner.
    if (source.root !== root) {
      for (const rel of mpkg.dreamteamer?.local_assets ?? [])
        moduleLocalAssets.push({ rel, owner: source.name, base: source.root })
    }
  }
  {
    const units = extensions.flatMap(e => (e.setup ?? []).map(u => ({ id: u.id, module: e.name, inputs: u.inputs })))
    // the packages the last compile held: on a claim, the one it did not hold is the incoming one
    const before = prevManifest?.modules ? new Set(prevManifest.modules.map(m => m.name)) : null
    const built = setupItemErrors(items, units, itemPackages, before)
    for (const w of built.warnings) console.warn(`⚠ ${w}`)
    if (built.errors.length) fail(built.errors.join("\n"))
    // a key item's key joins the declared env — or, set `reference: true` by every module that declares it,
    // the requested vars — before .env is read; its description is the key's `.env.example` line
    const rootName = sources.find(s => s.root === root)?.name
    for (const [id, r] of built.records) {
      builtItems.set(id, r)
      const k = r.env as string | undefined
      if (!k) continue
      const mods = r.modules as string[]
      declareOnce(k, `env/${id}`, r as { scope?: unknown; secret?: unknown })
      const sink = r.reference && !mods.includes(rootName) ? requestedVars : declaredEnv
      sink.set(k, [...(sink.get(k) ?? []), ...mods])
      quietKeys.set(k, r.needed === "optional" && r.default !== undefined)
      if (r.description && !envMeta.has(k)) envMeta.set(k, { description: String(r.description) })
    }
  }
  // `dreamteamer.vars` is the WORKSPACE's own declaration (root package.json, not a module's): the
  // keys a `${env:NAME}` template is allowed to name. Same missing-key question as
  // `dreamteamer.env`, one .env parse, two warnings — a module needs its key to RUN, a var is
  // needed the moment someone calls `dt resolve`, and only the workspace can declare one.
  // each entry a bare name or `{ name, description, example, scope, secret, input }`, read through the one
  // normaliser (cr-dt-012, ENV D24) — an object entry used to be refused here
  if (
    config.vars !== undefined &&
    (!Array.isArray(config.vars) || manifestKeys(config.vars).length !== config.vars.length)
  )
    fail(
      `dreamteamer.vars must be a list of env key names or { name, description, example } objects (got ${JSON.stringify(config.vars)})`
    )
  for (const k of ["env", "vars"] as const)
    for (const e of config[k] ?? [])
      if (typeof e === "object") declareOnce(e.name, `the workspace's dreamteamer.${k}`, e)
  for (const e of manifestKeys(config.vars))
    if (!envMeta.has(e.name) && (e.description || e.example))
      envMeta.set(e.name, { description: e.description, example: e.example })
  const declaredVars = manifestNames(config.vars)
  // two declarations of one key that disagree on where it is written or whether it is a secret: refused,
  // naming both, like the other shared-key disagreements (cr-dt-012, ENV D6). Only what a declaration
  // states is compared — a bare name states neither.
  {
    const clashes: string[] = []
    for (const [k, decls] of envDecls)
      for (const field of ["scope", "secret"] as const) {
        const stated = decls.filter(d => d[field] !== undefined)
        const other = stated.find(d => d[field] !== stated[0][field])
        if (other)
          clashes.push(
            `${k} is declared by ${stated[0].from} and by ${other.from} with another ${field} — they must agree`
          )
      }
    if (clashes.length) fail(clashes.join("\n"))
  }
  for (const [k, mods] of requestedVars) {
    if (!declaredVars.includes(k))
      for (const mod of mods)
        console.warn(`⚠ module ${mod} reads \${env:${k}} — add it to the workspace's dreamteamer.vars`)
  }
  // ⚠ THE ONE READ of the env layers (cr-dt-012: the shell, the workspace .env, the user file), shared with
  // the collections pass: an env-pointed `storage.path` renders against exactly the values the warnings
  // below name keys from. Values never reach any output or the manifest; a rendered storage path is the
  // one thing a value becomes, and it lands only in the gitignored runtime. `declared` is the workspace's
  // own list plus every module's request — the descriptor that names a var is the request to render it.
  // An empty or whitespace value is absent in its layer, as resolve's renderTemplate reads it, so
  // `FILES_FOLDER=` warns here exactly as a missing key does.
  const layered = layeredEnv({ root })
  const storageVars = {
    env: new Map([...layered].map(([k, v]) => [k, v.value])),
    workspaceFolder: root,
    declared: new Set([...declaredVars, ...requestedVars.keys()]),
    // a storage path naming a secret or a secret file's path is refused, as `dt resolve` refuses it
    secret: unrenderedNames(ws),
  }
  for (const [k, mods] of declaredEnv) {
    if (layered.has(k) || quietKeys.get(k)) continue
    const about = envMeta.get(k)?.description ? ` (${envMeta.get(k).description})` : ""
    for (const mod of mods) console.warn(`⚠ module ${mod} declares env key ${k}${about} — not set (dt env set ${k})`)
  }
  for (const k of declaredVars) {
    if (layered.has(k)) continue
    console.warn(
      `⚠ dreamteamer.vars declares ${k} — not set, so \${env:${k}} cannot render on this machine (dt env set ${k})`
    )
  }
  // a shell export that hides a file's value: the terminal and a Dock-launched app then read different
  // values, so it is named — the key and the file, never either value (ENV D15)
  for (const k of new Set([...declaredEnv.keys(), ...declaredVars])) {
    const v = layered.get(k)
    if (v?.source === "shell" && v.hides.length)
      console.warn(`⚠ ${k}: the shell's value hides ${v.hides.map(h => ENV_DISPLAY[h]).join(" and ")}`)
  }

  // Two root files kept current on every compile, both cheap and both about the FIRST run of a
  // stranger: `.env.example` lists every declared key with its description, so the warning above
  // points at a file that actually names them; `.vscode/extensions.json` recommends the editor
  // extension, so the first window offers it. Both are append/merge-only — nothing authored moves.
  {
    // one entry per key: a key one package declares as env and another requests as a var is one block
    const byKey = new Map<string, { key: string; modules: string[]; description?: string; example?: string }>()
    for (const [key, mods] of [...declaredEnv, ...requestedVars]) {
      let e = byKey.get(key)
      if (!e) {
        e = { key, modules: [], ...(envMeta.get(key) ?? {}) }
        byKey.set(key, e)
      }
      for (const m of mods) if (!e.modules.includes(m)) e.modules.push(m)
    }
    // the workspace's own declarations are never dropped; and a declared module not on disk yet (a git
    // module before `dt install`, a dependency before `npm install`) would drop keys it still declares
    const keep = [...declaredVars, ...manifestNames(config.env)]
    const complete = !Object.keys(pkg.dependencies ?? {}).some(
      n => !fs.existsSync(path.join(root, "node_modules", n, "package.json"))
    )
    const env = ensureEnvExample(
      root,
      [...byKey.values()],
      "# secrets for skills and modules go here (copy to .env; .env is never committed).\n# modules declare the env keys they require in their package.json dreamteamer.env list.\n",
      { keep, complete }
    )
    if (env.added.length) console.log(`✔ .env.example now names ${env.added.join(", ")}`)
    for (const k of env.moved)
      console.log(`✔ .env.example re-attributes ${k} (now declared by ${byKey.get(k)!.modules.join(", ")})`)
    for (const k of env.dropped) console.log(`✔ .env.example drops ${k} — no installed package declares it`)
    ensureEditorRecommendation(root)
  }

  // local-assets and postinstall: what `dt install` will do to a checkout
  // `local-assets` are the gitignored heavy folders a checkout SHARES by symlink instead of
  // duplicating — a browser profile dir, a model cache. Declared, never discovered. Every
  // refusal below is something the installer would otherwise hit at RUN time, on a machine nobody
  // is watching; the compiler is where a declaration is cheap to fix. (`src/checkout.ts` refuses
  // the escaping rel a second time when the plan is built — a runtime that writes a symlink
  // outside the root must not wait for the compiler to be run.)
  const ENGINE_OWNED = new Set([".env", "node_modules", ".dreamteamer", ".git"])
  const gitQ = (args: string[]): boolean => {
    try {
      execFileSync("git", args, { cwd: root, stdio: "ignore" })
      return true
    } catch {
      return false
    }
  }
  for (const a of [
    ...(config.local_assets ?? []).map(rel => ({ rel, owner: "workspace", base: root })),
    ...moduleLocalAssets,
  ]) {
    const abs = path.resolve(a.base, a.rel),
      rel = path.relative(root, abs)
    if (a.owner !== "workspace" && path.relative(a.base, abs).startsWith(".."))
      fail(
        `local_assets: "${a.rel}" (module ${a.owner}) escapes its module with .. — declare it at the workspace level instead`
      )
    // The workspace-level twin, and it earns its own line: a rel that climbs out of the ROOT
    // otherwise reached the gitignore check below, which cannot see a path outside the repo and
    // so told the operator to ignore something git will never match. `checkout.js` refuses the
    // same shape when the plan is built.
    if (rel.startsWith(".."))
      fail(
        `local_assets: "${a.rel}" escapes the workspace root with .. — a local asset must be a path INSIDE the workspace`
      )
    if (ENGINE_OWNED.has(rel.split(path.sep)[0]))
      fail(
        `local_assets: "${rel}" is engine-owned — install links .env and installs node_modules itself; never declare them`
      )
    if (gitQ(["ls-files", "--error-unmatch", rel]))
      fail(`local_assets: "${rel}" is tracked — a tracked path needs no link and a link would shadow it`)
    // ⚠ WITHOUT a trailing slash, and the message has to say so: a dir-only pattern (`.profiles/`)
    // matches neither a symlink nor a path that does not exist yet (measured, git 2.50) — and a
    // shared asset is exactly those two shapes, a symlink in every non-primary checkout and
    // absent before the first install.
    if (!gitQ(["check-ignore", "-q", rel]))
      fail(
        `local_assets: "${rel}" is not gitignored — add it to .gitignore WITHOUT a trailing slash (a worktree holds it as a symlink, and a dir-only pattern ignores neither a symlink nor an absent path); a shared asset must never be committed`
      )
  }
  if (config.postinstall != null && typeof config.postinstall !== "string")
    fail("dreamteamer.postinstall must be a single shell string")

  // `dependencies` names MODULES and must be acyclic. `peer_collections` names COLLECTIONS and
  // therefore cannot cycle at all — which is the whole reason it exists: two modules that each
  // reference a concept the other owns (crm needs `products`, rnd needs `contacts`) would be an
  // unbreakable ring under module-named deps, and are two independent peer declarations here.
  const moduleNames = new Set(sources.map(s => s.name))
  for (const [mod, deps] of moduleDeps) {
    for (const dep of deps) {
      if (dep === mod) fail(`module "${mod}" declares itself as a dependency`)
      if (refused.has(dep))
        fail(
          `module "${mod}" depends on "${dep}", which needs engine "${refused.get(dep)}" — this is ${engineVer}. Upgrade dreamteamer, or disable both.`
        )
      if (!moduleNames.has(dep)) {
        fail(
          `module "${mod}" depends on "${dep}", which is not installed — modules present: ${[...moduleNames].sort().join(", ")}\n  run: dt install ${dep}`
        )
      }
    }
  }
  // A module preset's absent member is a WARNING, never a failure: the preset is a list, and the
  // operator may have uninstalled a member on purpose.
  for (const [mod, members] of modulePresets) {
    for (const [member, v] of Object.entries(members)) {
      if (!moduleNames.has(member))
        console.warn(
          `⚠ module preset ${moduleId(mod)} names ${member} ${v}, which is not installed — dt install ${member}`
        )
    }
  }
  // npm's `peerDependencies` naming ANOTHER discovered module is a VERSION FLOOR: npm refuses the install
  // below it, and this refuses the channels npm never saw — an inline copy, an
  // install that went around the peer check. An absent sibling is `dependencies`' business, not this one's.
  {
    const byName = new Map(sources.map(s => [s.name, s]))
    const misses: string[] = []
    for (const [mod, floors] of moduleFloors)
      for (const [dep, range] of Object.entries(floors)) {
        const sib = byName.get(dep),
          have = moduleVersions.get(dep)
        if (!sib || dep === mod) continue
        const ok = satisfies(have, range as string)
        if (ok === null)
          console.warn(
            `⚠ module ${mod}: peerDependencies range "${range}" for "${dep}" (${have ?? "no version"}) not understood by the built-in checker (see src/lib/npm/satisfies.ts) — not verified`
          )
        else if (!ok)
          misses.push(
            `module "${mod}" ${moduleVersions.get(mod)} needs "${dep}" ${range} (its peerDependencies) — this workspace has ${have}, from ${CHANNEL_LABEL[sib.channel]}.\n  fix: ${dep === "dreamteamer" ? `dt update --engine (the engine is the workspace's pin; init and install never change it)` : sib.channel === "npm" ? `npm install "${dep}@${range}"` : `bring ${rel(sib.root)} to a version in ${range}`}`
          )
      }
    if (misses.length) fail(misses.join("\n"))
  }
  // DFS with an explicit path so the error can print the ring rather than just naming one module
  {
    const state = new Map<string, "open" | "done">() // name -> 'open' | 'done'
    const visit = (mod: string, trail: string[]): void => {
      if (state.get(mod) === "done") return
      if (state.get(mod) === "open") {
        const ring = [...trail.slice(trail.indexOf(mod)), mod]
        fail(
          `cyclic module dependencies: ${ring.join(" → ")}\n  a reference to a CONCEPT another module owns belongs in dreamteamer.peer_collections (a collection name), which cannot cycle.`
        )
      }
      state.set(mod, "open")
      for (const dep of moduleDeps.get(mod) ?? []) visit(dep, [...trail, mod])
      state.set(mod, "done")
    }
    for (const mod of moduleDeps.keys()) visit(mod, [])
  }

  const dataOwners = dataOwningModules(sources, fail)

  const disabled = new Set(config.disable ?? [])
  const disabledHits = new Set<unknown>(disabledModules) // bare entries were applied at discovery

  /** entries: runtime-relative path -> { sources: [workspace-relative], bytes } */
  const entries = new Map<string, CompileEntry>()
  /** ui-view sources carrying `overlay: true` — merged onto their base after discovery */
  const viewOverlays: { srcPath: string; runtimePath: string; moduleName: string }[] = []
  const isViewOverlay = (srcPath: string): boolean => {
    const text = fs.readFileSync(srcPath, "utf8")
    // the regex is only a cheap pre-filter, so it must not be stricter than YAML: a trailing comment
    // or space on the flag line still carries the flag (the parsed value is what decides)
    return /^overlay:\s*true\b/m.test(text) && loadSource(text, rel(srcPath))?.overlay === true
  }
  const counts: Record<string, number> = {}
  /** collection descriptors collected per name, a base and its overlays: name -> [{src, doc, moduleName}] */
  const descriptorGroups = new Map<string, DescriptorSource[]>()

  // ⚠ A runtime key is a POSIX path on every OS. Every reader of `entries` — the mixin, skill,
  // command and ui-view passes below, the harness adapters, extensions — matches it with `/`, and
  // `path.join` spells it with `\` on Windows, where no mixin loaded and the collections and skills
  // indexes came out empty.
  function addEntry(runtimePath: string, srcPath: string): void {
    runtimePath = toPosix(runtimePath)
    if (entries.has(runtimePath)) {
      const [, kind, entity] = /^([^/]+)\/([^/]+)/.exec(runtimePath) ?? []
      const entityId = (entity ?? "").replace(/\.[^.]+\.(yaml|md|json)$/, "")
      const prev = entries.get(runtimePath).sources[0].path
      fail(`name collision on ${kind?.replace(/s$/, "") ?? "entity"} "${entityId}"
    - ${prev}
    - ${rel(srcPath)}
  identity entities are never merged or shadowed (a collection declares \`overlay: true\` to add to another module's).
  either rename yours, or disable one: add "${kind}/${entityId}" to dreamteamer.disable in package.json.`)
    }
    const bytes = fs.readFileSync(srcPath)
    entries.set(runtimePath, { sources: [{ path: rel(srcPath), hash: sha256(bytes) }], bytes })
  }

  /** module names that actually put something into the compiled runtime — see the warning below */
  const contributedBy = new Set()

  for (const source of sources) {
    // an unrecognised folder at a module root is a typo'd kind or a kind the engine dropped —
    // both of which used to compile ✔ and contribute nothing (see NON_SOURCE_DIRS)
    const strays = strayKindDirs(source, root, moduleIgnores.get(source.name) ?? [], kinds)
    if (strays.length) {
      // `ignore` matches a FOLDER NAME, at the root and under `system/` alike, so the remedy has
      // to quote the bare name — suggesting "system/gizmos" would print an entry that matches
      // nothing and send the reader back for a second compile to find that out.
      const ignorable = [...new Set(strays.map(s => s.replace(/^system\//, "")))]
      fail(`module "${source.name}" (${rel(source.root)}) has folder(s) that are not a known kind: ${strays.join(", ")}
  known kinds: ${kinds.join(", ")}${contributed.length ? "" : `\n  a kind an extension adds (proofs/, for one) is known only while that extension is installed or its module is present`}
  if these are not sources, declare them: "dreamteamer": { "ignore": [${ignorable.map(s => `"${s}"`).join(", ")}] } in ${rel(path.join(source.root, "package.json"))}`)
    }
    for (const kind of kinds) {
      const srcDir = stagedKindDir(source.root, kind)
      // a half-moved module compiles its flat half and drops the rest — say so rather than
      // reporting ✔ over a silent partial read (the decision-156 failure shape). A declared build
      // folder is read instead of either spelling, so it has no half.
      if (srcDir === kindDir(source.root, kind) && bothLayouts(source.root, kind)) {
        console.warn(
          `⚠ module ${source.name}: both ${kind}/ and system/${kind}/ exist — the flat copy wins and system/${kind}/ is NOT compiled. finish the move.`
        )
      }
      if (!fs.existsSync(srcDir)) continue
      counts[kind] ??= 0
      // `collections/` is enumerated RECURSIVELY, so a namespaced descriptor can be authored at
      // `collections/health/doctors.collection.yaml` — mirroring where it lands in the runtime and
      // letting a workspace group its descriptors the same way its data is grouped.
      //
      // ⚠ This is load-bearing, not cosmetic. `schema-ops` derives a descriptor's source path from
      // its name, so `add-field` on `health/doctors` writes the nested path; with a flat readdir
      // that file was written, silently skipped, and the verb reported ✔ while changing nothing —
      // the decision-156 shape again. Every other kind stays flat: their ids are single segments.
      const names =
        kind === "collections"
          ? [...walk(srcDir)].map(f => path.relative(srcDir, f).split(path.sep).join("/"))
          : fs.readdirSync(srcDir).sort()
      for (const name of names) {
        if (name.startsWith(".")) continue
        if (excludedFromKind(contributed, kind, name)) continue
        const entityId = name.replace(/\.[^.]+\.(yaml|md|json)$/, "")
        // an entity entry is `<kind>/<id>` — a record reference — and names that entity in any module
        if (disabled.has(`${kind}/${entityId}`)) {
          disabledHits.add(`${kind}/${entityId}`)
          continue
        }
        const srcPath = path.join(srcDir, name)
        const isDir = fs.statSync(srcPath).isDirectory()
        if (kind === "collections" && !isDir) {
          // a base and its overlays merge — collect per collection name
          const bytes = fs.readFileSync(srcPath)
          // A `touch`ed file on the way to writing one is the ordinary way to arrive here. The
          // descriptor keeps its own wording — it is the one kind that can say what is missing.
          if (bytes.toString("utf8").trim() === "") {
            fail(
              `${rel(srcPath)}: collection source is empty — a descriptor needs at least 'name' and 'fields'. Delete the file, or write one.`
            )
          }
          const doc = loadSource(bytes.toString("utf8"), rel(srcPath))
          // a scalar or a list parses fine and then reads as undefined on every key below
          if (doc == null || typeof doc !== "object" || Array.isArray(doc)) {
            fail(
              `${rel(srcPath)}: collection source is not a mapping — a descriptor needs at least 'name' and 'fields'.`
            )
          }
          // a v1 source is refused with every other one, in one message (compile-collections.js)
          if (!doc.name) fail(`${rel(srcPath)}: descriptor needs 'name'`)
          if (!descriptorGroups.has(doc.name)) descriptorGroups.set(doc.name, [])
          descriptorGroups
            .get(doc.name)
            // a mapping with a name — compile-collections validates the rest, every file at once
            .push({
              src: { path: rel(srcPath), hash: sha256(bytes) },
              doc: doc as AuthoredDescriptor,
              moduleName: source.name,
            })
          contributedBy.add(source.name)
        } else if (FOLDER_KINDS.has(kind) && isDir) {
          // the folder's ENTITY file, not its payload — see refuseEmptySource
          const entityFile = path.join(srcPath, "SKILL.md")
          if (fs.existsSync(entityFile)) refuseEmptySource(entityFile)
          for (const file of walk(srcPath)) {
            addEntry(path.join(kind, name, path.relative(srcPath, file)), file)
            contributedBy.add(source.name)
          }
          counts[kind]++
        } else if (!isDir) {
          refuseEmptySource(srcPath)
          // a view OVERLAY is merged onto the view it names once every source is in (below), so
          // discovery order between the two modules never decides which is the base
          if (kind === "ui-views" && isViewOverlay(srcPath)) {
            viewOverlays.push({ runtimePath: toPosix(path.join(kind, name)), srcPath, moduleName: source.name })
            contributedBy.add(source.name)
            continue
          }
          // a setup item is staged below as the record built from every declaration of its id
          if (kind !== "env-items") addEntry(path.join(kind, name), srcPath)
          contributedBy.add(source.name)
          counts[kind]++
        } else {
          // nested dirs for file-shape kinds (e.g. date-partitioned) — recurse
          for (const file of walk(srcPath)) {
            refuseEmptySource(file)
            addEntry(path.join(kind, path.relative(srcDir, file)), file)
            contributedBy.add(source.name)
            counts[kind]++
          }
        }
      }
    }
  }

  // setup items: one built record per id (cr-dt-011, ESI D16-D18), its sources every declaration of it in
  // module order — so staleness reads each file, and `dt set` finds the first
  for (const [id, r] of builtItems) {
    const decls = items
      .filter(i => i.id === id)
      .sort((a, b) => (r.modules as string[]).indexOf(a.module) - (r.modules as string[]).indexOf(b.module))
    entries.set(`env-items/${id}.item.yaml`, {
      sources: decls.map(i => ({ path: i.file, hash: sha256(fs.readFileSync(path.join(root, i.file))) })),
      bytes: Buffer.from(dump(r)),
    })
  }
  if (builtItems.size) counts["env-items"] = builtItems.size

  // ui-view overlays: a same-id view carrying `overlay: true` MERGES onto the shipped one
  // The way a collection overlay refines a descriptor it does not own, so a workspace changes a
  // package's view in the few lines that differ instead of copying it (and losing every later fix
  // the package ships). DEEP, overlay wins at the leaves, a list is replaced whole, and `null`
  // REMOVES the key — the one spelling an overlay has for "the package sets this; I do not". A
  // view without the flag and the same id is still the collision `addEntry` names.
  const ownerOf = (file: string): ModuleSource | undefined =>
    sources
      .map(s => ({ s, at: rel(s.root) }))
      .filter(({ at }) => !at || file.startsWith(`${at}/`))
      .sort((a, b) => b.at.length - a.at.length)[0]?.s
  /** The workspace module's name: `workspace_module`'s folder under modules/, else the workspace package itself. */
  const wsModuleNameOf = (): string | undefined =>
    config.workspace_module
      ? sources.find(s => rel(s.root) === path.posix.join("modules", config.workspace_module))?.name
      : pkg.name
  // the workspace's own view overlays apply last, as its collection overlays do (lib/mergeOverlays.ts#overlayOrder)
  for (const o of overlayOrder(viewOverlays, channelOf, wsModuleNameOf())) {
    const e = entries.get(o.runtimePath)
    const id = path.posix.basename(o.runtimePath).replace(/\.ui-view\.yaml$/, "")
    if (!e)
      fail(
        `${rel(o.srcPath)}: an overlay of ui-view "${id}" (overlay: true), but no module ships a view "${id}" — drop \`overlay: true\` to make it a view of its own, or install the module that ships it.`
      )
    const bytes = fs.readFileSync(o.srcPath)
    const { overlay: _flag, ...ov } = loadSource(bytes.toString("utf8"), rel(o.srcPath)) ?? {}
    const merged = overlayView(loadSource(e.bytes.toString("utf8"), e.sources[0].path) ?? {}, ov)
    e.bytes = Buffer.from(dump(merged))
    e.sources.push({ path: rel(o.srcPath), hash: sha256(bytes) })
    e.module ??= moduleId(ownerOf(e.sources[0].path)?.name ?? "")
    ;(e.overlaidBy ??= []).push(moduleId(o.moduleName))
  }

  // modules ship a PRE-BUILT app.js that registers components/layouts against the surface's
  // registry (design "the UI": components are module code, never records). staged under
  // .dreamteamer/ui/<module>/app.js; the VS Code extension reads it off disk (decision 48) and
  // the legacy server served it at /ui. `dist/app.js` (a built bundle) wins over `app.js`
  // (plain-JS, host-provided Vue).
  //
  // `ui/` is the name — it matches where the bundle STAGES and what it is. `studio/` is the
  // original name and stays a fallback: the studio it referred to is archived (decisions 51, 93),
  // so the folder was named after a surface that no longer exists. Both are in NON_SOURCE_DIRS,
  // so neither trips the unknown-folder gate (decision 179).
  const uiModules = []
  const uiOwners = new Map() // shortName -> module name, for a readable collision error
  for (const source of sources) {
    const cand = ["ui/dist/app.js", "ui/app.js", "studio/dist/app.js", "studio/app.js"]
      .map(p => path.join(source.root, p))
      .find(p => fs.existsSync(p))
    if (!cand) continue
    // short name = full package name, url-safe: "@" stripped, "/" → "--"
    // (@a/crm and @b/crm used to both stage ui/crm — audit finding 4). unscoped
    // names are unchanged, so existing /ui/<name>/app.js paths survive.
    const shortName = source.name.replace(/^@/, "").replace(/\//g, "--")
    const prevOwner = uiOwners.get(shortName)
    if (prevOwner)
      fail(
        `ui bundle collision: modules "${prevOwner}" and "${source.name}" both stage ui/${shortName}/app.js — rename one package.`
      )
    uiOwners.set(shortName, source.name)
    addEntry(path.join("ui", shortName, "app.js"), cand)
    uiModules.push(shortName)
    // A UI bundle IS a contribution. Counting it here is what keeps the warning below honest —
    // a module whose whole purpose is a layout used to be told it "contributed no recognised
    // sources" while its layout was rendering in the app.
    contributedBy.add(source.name)
  }

  // A module that ships only folders the engine does not recognise compiles ✔ and contributes
  // NOTHING. Warn; do not fail, since a module that is temporarily source-free is the
  // operator's business, not the compiler's. Runs AFTER UI staging so a UI-only module counts.
  // ⚠ A module with a scaffolded-but-EMPTY kind folder is a module being AUTHORED, not a mistake.
  // `add modules` creates exactly that shape — eight empty kind folders — and a verb whose own
  // output triggers a warning reads as a broken install. The warning's remaining job is the case it
  // was written for: a module that ships nothing the engine recognises AT ALL, which is what
  // decision 156 cost two days. `kindDir` returns the flat path when neither layout exists, so this
  // is a genuine existence test on either spelling.
  const extensionNames = new Set(extensions.map(e => e.name))
  for (const source of sources) {
    if (contributedBy.has(source.name) || extensionNames.has(source.name) || modulePresets.has(source.name)) continue
    if (kinds.some(k => fs.existsSync(stagedKindDir(source.root, k)))) continue
    // the workspace's own module before its first source: in a clone git kept none of init's empty folders.
    // Anything beside its package.json may be a source in the wrong place, so it still warns; with no workspace
    // module the root is the whole repository, where a folder says nothing about sources.
    if (
      source.name === wsModuleNameOf() &&
      (!config.workspace_module || fs.readdirSync(source.root).every(f => f === "package.json" || f === ".DS_Store"))
    )
      continue
    console.warn(
      `⚠ module "${source.name}" (${rel(source.root)}) contributed no recognised sources — its folder names must match a known kind (${kinds.join(", ")}) or it must ship a UI bundle at ui/app.js`
    )
  }

  // An npm-installed module's `data/` is read by NOTHING: no root points into node_modules/, because
  // records there could never be committed (owns_data and `storage.owner: module` are refused for npm
  // above). A package shipping one — seed records, a stale copy — compiled ✔ and its records silently
  // never appeared. Say so, naming the package and the folder. A module whose OWN script reads the
  // folder (a workflow installer copying templates out of it) declares it: `"ignore": ["data"]`.
  for (const source of sources) {
    if (source.channel !== "npm" || (moduleIgnores.get(source.name) ?? []).includes("data")) continue
    const data = path.join(source.root, "data")
    let holds = false
    try {
      holds = fs.readdirSync(data, { recursive: true, withFileTypes: true }).some(e => e.isFile())
    } catch {
      /* no data/ */
    }
    if (holds)
      console.warn(
        `⚠ module ${source.name} ships ${rel(data)}/ and nothing reads it — a module installed from npm cannot hold records (node_modules/ is never committed), so no collection reads that folder. Vendor the module into modules/ or install it as a git module to keep records in it; if one of its own scripts reads the folder, declare "dreamteamer": { "ignore": ["data"] } in its package.json.`
      )
  }

  // mixins (descriptor v2): partial descriptors merged into the collections that list them
  const mixinDocs = new Map() // id -> doc (with `src` for staleness)
  for (const [rt, entry] of entries) {
    const m = /^mixins\/(.+)\.mixin\.yaml$/.exec(rt)
    if (!m) continue
    const doc = loadSource(entry.bytes.toString("utf8"), entry.sources[0].path)
    if (!doc || typeof doc !== "object") fail(`${entry.sources[0].path}: a mixin is a mapping`)
    const bad = Object.keys(doc).filter(
      k => !["name", "description", "use_when", "fields", "storage", "ids", "display", "constraints"].includes(k)
    )
    if (bad.length)
      fail(
        `${entry.sources[0].path}: unknown key(s) ${bad.join(", ")} — a mixin carries name · description · use_when · fields · storage · ids · display · constraints`
      )
    if (doc.name !== m[1]) fail(`${entry.sources[0].path}: name "${doc.name}" must equal the file's id "${m[1]}"`)
    if (!String(doc.description ?? "").trim())
      console.warn(
        `⚠ mixin ${m[1]} has no description — whoever reads it with dt get mixins/${m[1]} learns nothing about when to use it`
      )
    mixinDocs.set(m[1], { ...doc, src: entry.sources[0] })
  }

  // namespaces: the UNION of every module's declaration plus the workspace's (§8)
  //
  // This used to be "the workspace package.json only, never per-module", and the reason was real: a
  // module that can declare a namespace can rename where another module's records live. What it
  // cost was decision 130's own acceptance test — "a module compiles alone in a bare workspace" —
  // which no NAMESPACED module could ever pass, because the consuming workspace had to edit its
  // manifest before the module would compile. That is precisely the coupling the rule forbids.
  //
  // Three rules keep the protection:
  //   1. ONE OWNER per namespace. Two modules declaring it is a hard error naming both.
  //   2. USING one requires the dependency (checked per collection, below) — otherwise the union
  //      would let a second module squat in the first's namespace silently. Before the union, B
  //      alone simply failed loudly, and that accident was the safer behaviour.
  //   3. A WORKSPACE declaration duplicating a module's is a WARNING. Every existing workspace
  //      declares at the workspace level, and an upgrade must not brick compile.
  //
  // The resolved set is STAMPED INTO THE MANIFEST, so `namespace.js`, `parseRef`, the store, `check`
  // and the extension are all unchanged — they read the artifact, exactly as they read
  // `storage.base`. Config rather than records for the same bootstrap reason `git-modules` is: a
  // reference has to be parseable before anything has been compiled.
  const nsOwners = new Map() // namespace -> the module NAME that declares it
  for (const source of sources) {
    for (const ns of normalizeNamespaces(moduleNamespaces.get(source.name))) {
      const prev = nsOwners.get(ns)
      if (prev && prev !== source.name) {
        fail(
          `namespace "${ns}" is declared by ${moduleId(prev)} AND ${moduleId(source.name)} — one owner. Remove it from one (dt set modules/<m> namespaces=…).`
        )
      }
      nsOwners.set(ns, source.name)
    }
  }
  for (const ns of normalizeNamespaces(config.namespaces)) {
    const owner = nsOwners.get(ns)
    if (!owner) continue
    console.warn(
      `⚠ namespace "${ns}" is declared both by module ${moduleId(owner)} and at the workspace level — the module's declaration is the one that TRAVELS, so the workspace copy is redundant. Drop it: dt set modules/${moduleId(owner)} namespaces=${ns}`
    )
  }
  const namespaces = normalizeNamespaces([...nsOwners.keys(), ...(config.namespaces ?? [])])
  const collectionNames = [...descriptorGroups.keys()]
  for (const p of namespaceProblems(namespaces, collectionNames)) fail(p)
  // The silent failure this whole feature had to fix: a slash in a collection name used to compile
  // clean, land at `.dreamteamer/collections/<ns>/<name>.collection.yaml`, and then vanish — the
  // descriptor loader read one directory level, so the collection was simply absent from the
  // runtime while compile reported ✔ (the same shape as decision 156).
  // ⚠ THE STATED TRADE (§8): the namespace set is now a function of the INSTALLED MODULE SET, so
  // removing or disabling a namespace-owning module re-splits every reference into it. The record
  // layer's sentence is correct and cannot know that — `namespace.js` is pure and must stay so — so
  // the module half is appended here, where the module set is in hand.
  for (const p of unqualifiedProblems(collectionNames, namespaces)) {
    const guess = /but "([^"]+)" is not declared/.exec(p)?.[1]
    const gone = guess && prevManifestNamespaces(root).includes(guess) ? guess : null
    fail(
      gone
        ? `${p}\n  ⚠ "${gone}" WAS declared in the previous compile — by a module you just removed or disabled. Re-install it, or declare the namespace where the collection now lives: dt set modules/<m> namespaces=${gone}`
        : p
    )
  }

  // collections: descriptor format v2, the only format read
  // The engine's own collections are an implicit dependency of every module: the entity kinds the
  // compiler materializes, plus `repos` (because `install repos/<id>` clones them).
  const CORE_COLLECTIONS = new Set([...kinds, ...DERIVED_KINDS, "repos"])
  const engineName = engineId().replace(/@[^@]*$/, "")
  const wsDir = config.workspace_module
  const wsModuleName = wsDir ? sources.find(s => rel(s.root) === path.posix.join("modules", wsDir))?.name : pkg.name
  const {
    compiled: compiledColls,
    inert: inertSources,
    moduleColls,
  } = compileCollections({
    groups: descriptorGroups,
    mixins: mixinDocs,
    namespaces,
    nsOwners,
    runtimeKinds: new Set([...kinds, ...DERIVED_KINDS]),
    core: CORE_COLLECTIONS,
    moduleDeps,
    modulePresets,
    modulePeers,
    channelOf,
    wsModuleName,
    engineName,
    dataOwners,
    moduleSources: new Map(sources.map(s => [s.name, s])),
    unownableBecause,
    repoOf: moduleRoot => repoRootOf(moduleRoot, root),
    rel,
    dataPath: config.data_path ?? "data",
    vars: storageVars,
    moduleId,
    fail,
    warn: m => console.warn(m),
  })
  refusePlacementTransitions(root, compiledColls)
  counts.collections = 0
  const mergedCount = [...compiledColls.values()].filter(c => c.compiled.overlaid_by.length).length
  for (const [name, c] of compiledColls) {
    entries.set(path.posix.join("collections", `${name}.collection.yaml`), {
      sources: c.sources,
      bytes: Buffer.from(dump(c.doc, { noRefs: true })),
    })
    counts.collections++
  }

  // One record per discovered module, written from what discovery and the package pass already
  // established. `package.json` remains the source of truth and compile keeps reading it — this
  // is a photograph, never an input (see collections/modules.collection.yaml for why it earns a
  // place in core at all).
  //
  // The id strips an npm scope so `@dreamteamer/crm` reads as `crm`, which is what every message
  // in this engine already calls it. A collision is a hard failure rather than a silent overwrite:
  // two modules answering to one id would make `dependencies` ambiguous, and an ambiguous edge is
  // worse than no diagram.
  const idByModule = new Map()
  for (const source of sources) {
    const id = moduleId(source.name)
    const clash = idByModule.get(id)
    if (clash && clash !== source.name)
      fail(`modules "${clash}" and "${source.name}" both resolve to the id "${id}" — rename one.`)
    idByModule.set(id, source.name)
  }
  const presetProjection = (names: string[]) => {
    const installed = names.filter(n => sources.some(s => s.name === n)).length
    return {
      preset: true,
      members: names.map(n => `modules/${moduleId(n)}`),
      preset_summary: `preset · ${names.length} members · ${installed} installed`,
    }
  }
  for (const source of sources) {
    const id = moduleId(source.name)
    let pkg: PackageJson = {}
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(source.root, "package.json"), "utf8"))
    } catch {
      /* inline workspace source */
    }
    const mpkg = pkg.dreamteamer ?? {}
    // What this module is FOR, in one line. `dreamteamer.description` wins; npm's own top-level
    // `description` is the fallback, because it is the one place a package author already writes
    // that sentence — six modules on one dogfood workspace had authored it THERE and every
    // `dt list modules` row read `-` for description. There is no derivation past that and there
    // should not be: a module is the only place that knows.
    const description = [mpkg.description, pkg.description].find(s => typeof s === "string" && s.trim())
    // A module with no sentence renders as a bare title at the head of its section in the
    // listing — the one place a session learns what an AREA of the workspace is for.
    // Same shape as the per-collection warning: non-blocking, named per offender.
    if (!description)
      console.warn(
        `⚠ module ${source.name} has no description — set "description" in its package.json; it heads its own section in the listing every session loads`
      )
    const record = {
      name: source.name,
      // Authored wins; the derived fallback title-cases the id the same way a collection's
      // `title` is derived. `@dreamteamer/crm` -> "Crm" until crm declares "CRM" — which is
      // the point: the module is the only place that knows.
      title: typeof mpkg.title === "string" && mpkg.title ? mpkg.title : titleCase(id),
      ...(description ? { description } : {}),
      // §8: the namespaces THIS module declares — projected from its package.json, so
      // `dt list modules` answers "who owns hr?" without reading seven package.json files.
      ...(normalizeNamespaces(mpkg.namespaces).length ? { namespaces: normalizeNamespaces(mpkg.namespaces) } : {}),
      // §10: the folder name, not an internal channel word, so `dt status` needs no legend.
      location: locationOf(source, root),
      path: rel(source.root) || ".",
      // The module's RUNNABLE entry points — `bin/<file>`, the folder NON_SOURCE_DIRS waves through.
      // A module whose procedure is a script has no skill or command to say so. This is the
      // POINTER that the procedure exists (on the module record; `dt run <module>` prints the
      // scripts), never its arguments — those stay in the skill.
      ...(binEntries(source.root).length ? { bin: binEntries(source.root) } : {}),
      // ...and the scripts it runs BY NAME (`dt run <id> <name>`), the pointer that survives a module
      // moving its code into dist/ — where `bin/` no longer exists to be listed.
      ...(mpkg.scripts && Object.keys(mpkg.scripts).length ? { scripts: Object.keys(mpkg.scripts).sort() } : {}),
      ...(mpkg.owns_data === true ? { owns_data: true } : {}),
      // Declared module names become record IDS here, because that is what a reference
      // resolves against. An undeclared/unknown name would dangle, and `check` would say so —
      // but compile has already failed on that case (the acyclicity pass resolves every one).
      // ⚠ A reference VALUE is `<collection>/<id>`, never a bare id — `check` rejects the bare
      // form, which is exactly what it did to the first pass of this projection (63 violations).
      ...(moduleDeps.get(source.name)?.length
        ? { dependencies: moduleDeps.get(source.name).map(n => `modules/${moduleId(n)}`) }
        : {}),
      ...(modulePeers.get(source.name)?.length
        ? { peer_collections: modulePeers.get(source.name).map(c => `collections/${c}`) }
        : {}),
      ...(moduleColls.get(source.name)?.size
        ? { collections: [...moduleColls.get(source.name)].sort().map(c => `collections/${c}`) }
        : {}),
      // A MODULE PRESET (CR-dt-008): its members as references, and how many of them are here.
      ...(modulePresets.has(source.name) ? presetProjection(Object.keys(modulePresets.get(source.name)!)) : {}),
    }
    const bytes = Buffer.from(dump(record))
    // ⚠ The source hash is the hash of the SOURCE FILE, not of the projected record. Hashing the
    // output made every source "differ" on the next run, so `staleness` reported the workspace
    // stale immediately after a clean compile — the one signal that has to stay trustworthy.
    const pkgPath = path.join(source.root, "package.json")
    const pkgBytes = fs.existsSync(pkgPath) ? fs.readFileSync(pkgPath) : bytes
    entries.set(path.posix.join("modules", `${id}.module.yaml`), {
      sources: [{ path: rel(pkgPath), hash: sha256(pkgBytes) }],
      bytes,
    })
    counts.modules = (counts.modules ?? 0) + 1
  }

  // ONE source, rendered verbatim into every harness's instruction file. It is registered as a
  // manifest entry for exactly one reason: `staleness` walks manifest sources, so a file that is
  // not one can be edited forever without `dt status` ever saying the harness files lag it — and a
  // silent lag on the file carrying the operator's rules is the worst possible thing to be silent
  // about. The runtime copy is never read by anything; the manifest ENTRY is the whole point.
  // uppercase, like the harness files it feeds; the readdir — not existsSync — because on a
  // case-insensitive filesystem `dreamteamer.md` and `DREAMTEAMER.md` are one path
  if (fs.readdirSync(root).includes("dreamteamer.md"))
    fail(
      `the instructions source is DREAMTEAMER.md, and dreamteamer.md is not read — rename it (git mv dreamteamer.md DREAMTEAMER.md; on a case-insensitive filesystem go through a temporary name), then compile.`
    )
  const instructionsPath = path.join(root, INSTRUCTIONS_SOURCE)
  if (fs.existsSync(instructionsPath)) {
    const bytes = fs.readFileSync(instructionsPath)
    refuseManagedMarkers(bytes.toString("utf8"), rel(instructionsPath))
    entries.set("instructions.md", { sources: [{ path: rel(instructionsPath), hash: sha256(bytes) }], bytes })
  }

  // unresolved references are compile errors (an agent's declared skills)
  const skillIds = new Set([...entries.keys()].filter(k => k.startsWith("skills/")).map(k => k.split("/")[1]))
  for (const [rt, e] of entries) {
    // A SKILL whose frontmatter is not YAML compiled ✔ and was refused one gate later by `check`,
    // naming the compiled copy under .dreamteamer/ that nobody can edit — found when an installed
    // package shipped a description holding `: `. Parsed here, where the source path is known.
    if (/^skills\/[^/]+\/SKILL\.md$/.test(rt)) {
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(e.bytes.toString("utf8"))
      if (fm) loadSource(fm[1], e.sources[0].path)
    }
    if (rt.startsWith("agents/")) {
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(e.bytes.toString("utf8"))
      const doc = fm ? loadSource(fm[1], e.sources[0].path) : {}
      for (const sk of doc.skills ?? []) {
        if (!skillIds.has(String(sk).replace(/^skills\//, ""))) fail(`${rt}: references unknown skill "${sk}"`)
      }
    }
  }
  if (disabledHits.size < disabled.size) {
    for (const d of disabled)
      if (!disabledHits.has(d)) console.warn(`⚠ dreamteamer.disable entry "${d}" matched nothing`)
  }

  // ui-views and command-bindings: validated against the collection each one names
  // `layout` is not validated: the engine validates a value only where it interprets it, and a layout
  // id is opaque payload for whichever surface renders it (an unregistered one degrades there). Filter
  // operators, field names and templates the engine does interpret, so a typo fails here rather than
  // as a view that draws nothing or a gate that never opens. A view's compiled file is its source plus
  // `compiled.display`: its display merged over its collection's.
  const collectionOf = (ref: unknown): Descriptor | null => {
    const name = String(ref ?? "").replace(/^collections\//, "")
    const e = name && entries.get(path.posix.join("collections", `${name}.collection.yaml`))
    return e ? load<Descriptor>(e.bytes.toString("utf8")) : null
  }
  const fieldsKnown = (d: Descriptor | null | undefined): Record<string, Field> | undefined =>
    d ? fieldsOf(d) : undefined
  // a module declaring a peer that is not installed may name a field that peer's overlay adds
  const lenientFor = (file: string): boolean => {
    const owner = sources
      .map(s => ({ s, at: rel(s.root) }))
      .filter(({ at }) => !at || file.startsWith(`${at}/`))
      .sort((a, b) => b.at.length - a.at.length)[0]?.s
    return (modulePeers.get(owner?.name) ?? []).some(p => !descriptorGroups.has(p))
  }
  const v1Sources: string[] = []
  for (const [rt, e] of entries) {
    if (!rt.startsWith("ui-views/")) continue
    const file = e.sources[0].path
    const view = loadSource(e.bytes.toString("utf8"), file)
    const d = view?.collection ? collectionOf(view.collection) : null
    const groupFields = (f: unknown): Record<string, Field> | undefined => {
      const t = d && f ? targetsOf(fieldsOf(d)[f as string]) : null
      return Array.isArray(t) && t.length === 1 ? fieldsKnown(collectionOf(`collections/${t[0]}`)) : undefined
    }
    const { errors, warnings, v1 } = viewErrors(view, {
      file,
      fields: fieldsKnown(d),
      groupFields,
      lenient: lenientFor(file),
    })
    if (v1) {
      v1Sources.push(file)
      continue
    }
    if (errors.length) fail(errors.join("\n  "))
    for (const w of warnings) console.warn(`⚠ ${w}`)
    const text = e.bytes.toString("utf8")
    const provenance = e.overlaidBy ? { module: e.module, overlaid_by: e.overlaidBy } : {}
    e.bytes = Buffer.from(
      `${text}${text.endsWith("\n") ? "" : "\n"}${dump({ compiled: { display: viewDisplay(d ? displayOf(d) : {}, view), ...provenance } })}`
    )
  }
  // a command's id is its path under commands/, folders included: `commands/rnd/design.command.md` is
  // `rnd/design`, typed as `/rnd:design` — the folder is the namespace, as claude-code already reads it
  const commandIds = new Set(
    [...entries.keys()]
      .filter(k => k.startsWith("commands/"))
      .map(k => k.slice("commands/".length).replace(/\.command\.md$/, ""))
  )
  for (const [rt, e] of entries) {
    if (!rt.startsWith("command-bindings/")) continue
    const file = e.sources[0].path
    const b = loadSource(e.bytes.toString("utf8"), file)
    if (bindingErrors(b, { file }).v1) {
      v1Sources.push(file)
      continue
    }
    const cmd = String(b?.command ?? "").replace(/^commands\//, "")
    if (!cmd || !commandIds.has(cmd)) fail(`${rt}: references unknown command "${b?.command ?? ""}"`)
    const coll = String(b?.collection ?? "").replace(/^collections\//, "")
    if (!coll || !descriptorGroups.has(coll)) fail(`${rt}: references unknown collection "${b?.collection ?? ""}"`)
    const { errors, warnings } = bindingErrors(b, {
      file,
      fields: fieldsKnown(collectionOf(coll)),
      lenient: lenientFor(file),
    })
    if (errors.length) fail(errors.join("\n  "))
    for (const w of warnings) console.warn(`⚠ ${w}`)
  }
  if (v1Sources.length) fail(v1Refusal(v1Sources.sort()))

  // After the whole compile is assembled and BEFORE any output is replaced: an extension that owns a
  // source kind judges its entries against the final merged schemas (proofs name artifacts and filter
  // on fields, so only the assembled workspace can say whether they mean anything). The draft is data
  // only — no filesystem writer, no Store, no environment VALUES, key names only. An error fails the
  // compile exactly like a built-in check; notes print after the summary.
  const notes = []
  if (extensions.some(e => e.analyze)) {
    const descriptors = new Map()
    for (const [rt, e] of entries) {
      if (!rt.startsWith("collections/")) continue
      const doc = load<Descriptor>(e.bytes.toString("utf8"))
      if (doc?.name) descriptors.set(doc.name, withAuthoredFields(doc))
    }
    const draft = Object.freeze({
      entries,
      descriptors,
      modules: sources.map(s => ({
        id: moduleId(s.name),
        name: s.name,
        root: rel(s.root) || ".",
        channel: s.channel as "inline" | "npm",
      })),
      declaredVars: [...declaredVars],
      declaredEnv: [...declaredEnv.keys()],
      previousManifest: prevManifest,
      parse: <T>(rt: string) => {
        const doc = loadSource(entries.get(rt).bytes.toString("utf8"), entries.get(rt).sources[0].path)
        return (rt.startsWith("collections/") ? withAuthoredFields(doc) : doc) as T
      },
    })
    for (const ext of extensions) {
      if (!ext.analyze) continue
      const out = (ext.analyze(draft) ?? {}) as { errors?: string[]; warnings?: string[]; notes?: string[] }
      if (out.errors?.length) fail(out.errors.join("\n  "))
      for (const w of out.warnings ?? []) console.warn(`⚠ ${w}`)
      notes.push(...(out.notes ?? []))
    }
  }

  // extension code for the harness pass, run BEFORE anything is replaced
  // A contributed renderer that throws must leave the last good runtime and every harness file
  // byte-for-byte as they were — so it runs here, on data, and the write pass below only writes.
  let contributions
  try {
    contributions = renderContributions({ entries, harnesses, version: engineVer, extensions })
  } catch (e) {
    fail(e.message)
  }

  // mkdir the runtime ROOT unconditionally: with zero entries nothing below created it, so the
  // manifest write at the end failed ENOENT — `init` followed by `compile` in a fresh workspace
  // crashed on the one path a new user takes first.
  fs.mkdirSync(RUNTIME, { recursive: true })
  // clear each kind's folder, plus `system/` — a runtime compiled by a pre-flatten engine has the
  // whole tree under there, and leaving it would keep stale descriptors on disk beside the fresh
  // ones. Never `rm -rf` the runtime root itself: it also holds the write lock.
  // ⚠ DERIVED_KINDS too, not just KINDS. `modules/` is projected rather than staged, so it was not
  // in this loop and never got cleared — a module that was RENAMED or REMOVED left its old record
  // behind forever, listing collections that no longer exist. `check` reads those records like any
  // other, so it surfaced as a dangling reference in a file nobody had touched, twice in one day
  // (the workspace module's own record after it was renamed, and a domain module's after it was
  // folded into another). The
  // runtime is build output; stale build output is the compiler's problem, not the reader's.
  // ⚠ AND every kind the PREVIOUS compile staged: an extension uninstalled since then leaves its
  // compiled folder behind otherwise, read by nothing and listed by `dt list` for ever.
  const prevKinds = (prevManifest?.["source-kinds"] ?? [])
    .map(k => k.kind)
    .filter(k => typeof k === "string" && /^[a-z][a-z0-9-]*$/.test(k))
  for (const kind of new Set([...kinds, ...DERIVED_KINDS, ...prevKinds]))
    fs.rmSync(path.join(RUNTIME, kind), { recursive: true, force: true })
  fs.rmSync(path.join(RUNTIME, "system"), { recursive: true, force: true })
  fs.rmSync(path.join(RUNTIME, "ui"), { recursive: true, force: true })
  for (const [rt, e] of entries) {
    const dest = path.join(RUNTIME, rt)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, e.bytes)
  }

  // What the harness blocks should TELL an agent about where sources live — measured, not assumed.
  // A workspace still on the nested layout was being handed prose naming the flat one, and that
  // block is the first thing a session reads.
  const anyFlat = sources.some(s => kinds.some(k => fs.existsSync(path.join(s.root, k))))
  const anyNested = sources.some(s => kinds.some(k => fs.existsSync(path.join(s.root, "system", k))))
  const sourceLayout = anyFlat && anyNested ? "mixed" : anyNested ? "nested" : "flat"
  const {
    outputs: adapterOutputs,
    blocks: adapterBlocks,
    summary: harnessSummary,
  } = runHarnessAdapters({
    root,
    entries,
    harnesses,
    prevManifest,
    sourceLayout,
    namespaces,
    version: engineVer,
    workspaceModule: config.workspace_module ?? "",
    extensions,
    kinds: contributed.map(k => k.kind),
    contributions,
  })
  // the root harness files are build output: gitignored, so a bare clone gets them from `compile`
  {
    const added = ensureGitignored(
      root,
      [...new Set(adapterBlocks)].filter(f => !f.includes("/"))
    )
    if (added.length)
      console.log(
        `✔ .gitignore now ignores ${added.join(", ")} — generated by compile; \`git rm --cached\` them once if they were tracked`
      )
  }
  // and a row file merges by row: `.gitattributes` kept current the same way; `dt install` registers the driver
  const rowDescriptors = [...compiledColls.values()].map(c => ({ ...c.doc, compiled: c.compiled }) as Descriptor)
  for (const f of ensureRowsAttributes(root, rowDescriptors)) console.log(`✔ ${f} now merges row files by row`)

  const manifest = {
    compiled: new Date().toISOString(),
    host: engineId(),
    // ⚠ THE VERSION AS A PLAIN SEMVER, beside `host`, for a consumer that has to COMPARE it.
    //
    // The VS Code extension pins a HARD MINIMUM engine version and refuses to load below it with
    // a clear message — a version check rather than a capability handshake, because a handshake
    // answers "can you do X" one capability at a time and the failure it has to prevent is
    // structural: an extension built against this wave's exports calling into a 0.17 engine
    // throws out of `activate()` before the tree view exists, which VS Code renders as its
    // `viewsWelcome` text — the symptom naming the one thing that is definitely fine.
    //
    // `host` cannot serve: it is `name@version` and needs parsing, and a consumer that parses a
    // display string is a consumer that breaks when the display changes. The other two pin
    // surfaces are `engineVersion()` (in-process) and `dt --version` (a subprocess).
    engine: engineVer,
    // The declared namespace list, carried across the boundary so the RECORD layer can split a
    // reference without importing the compiler or re-reading package.json — the same reason
    // `storage.base` is a field instead of a path test. An older runtime has no key here, which
    // reads as "no namespaces", which is exactly right for a workspace that never declared any.
    namespaces,
    // What the record layer needs to judge an exports manifest (cr-dt-004) without reading package.json.
    package: pkg.name ?? null,
    data_path: config.data_path ?? "data",
    // The extensions this runtime was compiled WITH, and the source kinds they staged — so the next
    // compile can prune a kind whose extension is gone, and `staleness` can walk a contributed kind
    // without loading any extension code.
    ...(extensions.length ? { extensions: extensions.map(e => ({ name: e.name, version: e.version })) } : {}),
    ...(contributed.length
      ? { "source-kinds": contributed.map(k => ({ kind: k.kind, exclude: k.exclude, extension: k.extension })) }
      : {}),
    // ⚠ BOTH KEYS FOR ONE RELEASE. `location` is the new spelling; `channel` stays so a reader
    // that has not moved — `runtime.sourceRoots`'s npm filter, and the extension — keeps working
    // against a runtime this engine compiled. Removed in 0.20.0.
    modules: sources.map(s => ({
      name: s.name,
      location: locationOf(s, root),
      channel: s.channel,
      root: rel(s.root) || ".",
    })),
    ui: uiModules.sort(),
    // modules refused for their engine floor — staleness does not report their files as new
    ...(refused.size ? { refused: [...refused].map(([name, engine]) => ({ name, engine })) } : {}),
    // overlays of a peer nobody installed: compiled into nothing, still sources — staleness knows them
    ...(inertSources.length ? { inert: inertSources } : {}),
    "adapter-outputs": adapterOutputs.sort(),
    // the root files whose managed BLOCK this compile rewrote — never pruned
    "adapter-blocks": adapterBlocks.sort(),
    entries: Object.fromEntries(
      [...entries].map(([rt, e]) => [rt, { sources: e.sources, hash: sha256(e.bytes) }]) // sources: [{path, hash}] — per-SOURCE hashes power staleness
    ),
  }
  fs.writeFileSync(path.join(RUNTIME, "manifest.yaml"), dump(manifest))

  const summary = kinds
    .filter(k => counts[k])
    .map(k => `${counts[k]} ${k}${k === "collections" && mergedCount ? ` (${mergedCount} merged)` : ""}`)
    .join(", ")
  const sourceLabel = config.workspace_module
    ? `${sources.length} module(s) (workspace_module: ${config.workspace_module})`
    : `${sources.length - 1} module(s) + workspace`
  console.log(`✔ compiled ${summary || "nothing"} from ${sourceLabel} → .dreamteamer`)
  for (const line of harnessSummary) console.log(`✔ harness ${line}`)

  for (const n of notes) console.log(n)
  return 0
}

/**
 * What the PREVIOUS compile resolved, for the one message that needs to know a namespace has just
 * disappeared rather than never existing. Read off the runtime on disk, which at this point in
 * compile is still the old one.
 */
function prevManifestNamespaces(root: string): string[] {
  return normalizeNamespaces(readManifest(root)?.namespaces)
}

/**
 * A `storage.under` that is REMOVED or CHANGED while records still sit under the old declaration is
 * refused. The compiled descriptor is the only thing that knows where those records are: the moment it
 * is rewritten, listing, check and relocate all read the new layout and the old child folders fall out
 * of every walk. So the runtime about to be replaced is read first, and a transition with records in
 * the way names the safe order: `relocate --to-root` under the OLD declaration, then compile, then
 * `relocate`. Adding `under` moves nothing out of sight and is not refused.
 */
function refusePlacementTransitions(root: string, compiledColls: Map<string, CompiledCollection>): void {
  // a runtime an older engine wrote has no `compiled` blocks to compare against; the converter carries
  // placement over unchanged, so there is no transition to refuse
  let previous
  try {
    previous = loadCompiledDescriptors(root)
  } catch (e) {
    if (e.message === STALE_RUNTIME) return
    throw e
  }
  if (!previous) return
  for (const [name, c] of compiledColls) {
    const prev = previous.get(name)
    const was = storageOf(prev).under
    if (!was?.collection || !was.subfolder) continue
    const parent = previous.get(was.collection)
    if (!parent) continue
    const now = c.storage.under ? { ...c.storage.under, collection: c.compiled.under_collection } : null
    const newParentPath = now ? compiledColls.get(now.collection)?.storage.path : null
    const parentPath = storageOf(parent).path
    const same =
      now && now.collection === was.collection && now.subfolder === was.subfolder && newParentPath === parentPath
    if (same) continue
    let n = 0
    for (const r of placedRecords(prev, path.join(root, storageOf(prev).path), path.join(root, parentPath)))
      if (r.parentId !== null) n++
    if (!n) continue
    const what = !now
      ? "storage.under was removed"
      : now.collection !== was.collection || now.subfolder !== was.subfolder
        ? `storage.under changed (${was.subfolder} → ${now.subfolder})`
        : `${was.collection}'s storage.path changed (${parentPath} → ${newParentPath})`
    fail(
      `collection "${name}": ${what}, but ${n} ${name} record(s) still sit inside ${was.collection} folders (${parentPath}/<id>/${was.subfolder}/) — compiling would stop every reader seeing them. First move them out under the CURRENT declaration: dreamteamer relocate ${name} --to-root, then compile${now ? `, then dreamteamer relocate ${name} to place them again` : ""}.`
    )
  }
}

/**
 * a bad source THROWS (review finding 8: process.exit killed --watch on the first typo
 * and made server-triggered recompiles impossible). the CLI boundary prints and exits.
 */
export class CompileError extends Error {}

const MANAGED_MARKERS = [
  ["the orientation block", BEGIN],
  ["the orientation block", END],
  ["the instructions block", INSTRUCTIONS_BEGIN],
  ["the instructions block", INSTRUCTIONS_END],
  ["the listing block", LISTING_BEGIN],
  ["the listing block", LISTING_END],
]

function refuseManagedMarkers(text: string, srcPath: string): void {
  const lines = text.split("\n")
  for (const [i, line] of lines.entries()) {
    for (const [which, marker] of MANAGED_MARKERS) {
      if (!line.includes(marker)) continue
      fail(
        `${srcPath}:${i + 1}: contains the managed marker ${marker}, which delimits ${which} in the harness files. This source is rendered verbatim into that block, so the quoted copy is found before the real delimiter and the block is rewritten around the wrong place. Describe the block instead of quoting its marker.`
      )
    }
  }
}

function fail(msg: string): never {
  throw new CompileError(`compile error: ${msg}`)
}

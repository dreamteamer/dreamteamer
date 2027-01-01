import Ajv from "ajv"
import addFormats from "ajv-formats"
import path from "node:path"
import { targetsOf } from "../../record/descriptor.ts"
import { COLLECTION_LINE_CAP, collectionLineLength, startsCapitalised } from "../../record/collectionLine.ts"
import { baseNameOf, defaultStoragePath, inflects, namespaceOf } from "../../record/namespace.ts"
import { patternRe } from "../../record/records.ts"
import { renderTemplate } from "../../workspace/renderTemplate.ts"
import { resolveFields } from "./resolveFields.ts"
import { singular } from "../../lib/singular.ts"
import { storageOverlaps } from "./storageOverlaps.ts"
import { subpathProblem } from "./subpathProblem.ts"
import { toJsonSchema } from "./toJsonSchema.ts"
import type { AuthoredDescriptor, Descriptor } from "../../types.ts"
import { isV2 } from "../isV2.ts"
import { mergeMixins } from "./mergeMixins.ts"
import { mergeOverlays, overlayOrder } from "./mergeOverlays.ts"
import { nameErrors } from "./nameErrors.ts"
import { shapeErrors } from "./shapeErrors.ts"
import type { CompiledCollection, DescriptorSource } from "../types.ts"
import type { ModuleSource } from "../../workspace/types.ts"
import type { SourceRef } from "../types.ts"
import { v1Refusal } from "../v1Refusal.ts"

interface CollectionsContext {
  groups: Map<string, DescriptorSource[]>
  mixins: Map<string, Partial<AuthoredDescriptor> & { src?: SourceRef }>
  namespaces: string[]
  nsOwners: Map<string, string>
  runtimeKinds: Set<string>
  core: Set<string>
  moduleDeps: Map<string, string[]>
  /** module preset name -> { member: exact version }; a dependency on a preset reaches its members */
  modulePresets?: Map<string, Record<string, string>>
  modulePeers: Map<string, string[]>
  channelOf: Map<string, string>
  wsModuleName: string | undefined
  engineName: string
  dataOwners: Map<string, { root: string; channel: string }>
  moduleSources: Map<string, ModuleSource>
  unownableBecause: (source: ModuleSource) => string | null
  repoOf: (moduleRoot: string) => string
  rel: (p: string) => string
  dataPath: string
  vars: { env: Map<string, string>; workspaceFolder: string; declared: Set<string>; secret: ReadonlySet<string> }
  moduleId: (n: string) => string
  fail: (msg: string) => never
  warn: (msg: string) => void
}

/**
 * Content-word Jaccard between two clauses, thresholded. Short words and the join words of
 * English carry no signal here; ≥ 0.5 of the remaining vocabulary shared is a paraphrase.
 */
function paraphrases(description: unknown, useWhen: unknown): boolean {
  const STOP = new Set([
    "this",
    "that",
    "with",
    "from",
    "into",
    "here",
    "when",
    "what",
    "never",
    "every",
    "their",
    "there",
    "them",
    "they",
    "have",
    "been",
    "each",
    "than",
    "then",
    "only",
    "also",
    "before",
    "after",
    "about",
  ])
  const words = (t: unknown): Set<string> =>
    new Set(
      String(t ?? "")
        .toLowerCase()
        .replace(/[`'"“”‘’()[\],.;:—–-]/g, " ")
        .split(/\s+/)
        .filter(w => w.length > 3 && !STOP.has(w))
    )
  const a = words(description),
    b = words(useWhen)
  if (!a.size || !b.size) return false
  let shared = 0
  for (const w of b) if (a.has(w)) shared++
  return shared / (a.size + b.size - shared) >= 0.5
}

let ajv: InstanceType<typeof Ajv.default> | null = null

const schemaAjv = () => {
  if (!ajv) {
    ajv = new (Ajv as unknown as typeof Ajv.default)({ allErrors: true, strict: false })
    ;(addFormats as unknown as typeof addFormats.default)(ajv)
    ajv.addFormat("markdown", true)
    ajv.addFormat("html", true)
  }
  return ajv
}

const titleCase = (id: string): string =>
  String(id)
    .split(/[_\-\s/]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ")

/**
 * @param {object} ctx
 * @param {Map<string, {src, doc, moduleName}[]>} ctx.groups   collection name -> its sources
 * @param {Map<string, object>} ctx.mixins                       mixin id -> doc (with `src`)
 * @param {string[]} ctx.namespaces
 * @param {Map<string,string>} ctx.nsOwners                      namespace -> module name
 * @param {Set<string>} ctx.runtimeKinds                         storage paths that are build output
 * @param {Set<string>} ctx.core                                 collections every module may reference
 * @param {Map<string,string[]>} ctx.moduleDeps
 * @param {Map<string,Record<string,string>>} [ctx.modulePresets]  module preset name -> { member: exact version }; a dependency on a preset reaches its members
 * @param {Map<string,string[]>} ctx.modulePeers
 * @param {Map<string,string>} ctx.channelOf                     module name -> inline | npm
 * @param {string} ctx.wsModuleName
 * @param {string} ctx.engineName
 * @param {Map<string,{root}>} ctx.dataOwners                    owns-data modules — every collection defaults to `storage.owner: module`
 * @param {Map<string,{name,root,channel}>} ctx.moduleSources   every module source, for a descriptor that names `storage.owner: module`
 * @param {(source: object) => string|null} ctx.unownableBecause  why a module cannot hold records, or null
 * @param {(moduleRoot: string) => string} ctx.repoOf            workspace-relative git repo of a module root
 * @param {(p: string) => string} ctx.rel
 * @param {string} ctx.dataPath
 * @param {{env: Map<string,string>, workspaceFolder: string, declared: Set<string>, secret: ReadonlySet<string>}} ctx.vars  what an env-pointed `storage.path` renders against: this machine's layered values, the root, every declared var, and the keys it may never name
 * @param {(n: string) => string} ctx.moduleId
 * @param {(msg: string) => never} ctx.fail
 * @param {(msg: string) => void} ctx.warn
 * @returns {{ compiled: Map<string, {doc, sources}>, inert: {path, hash}[], moduleColls: Map<string, Set<string>> }}
 */
export function compileCollections(ctx: CollectionsContext): {
  compiled: Map<string, CompiledCollection>
  inert: SourceRef[]
  moduleColls: Map<string, Set<string>>
} {
  const {
    groups,
    mixins,
    namespaces,
    nsOwners,
    runtimeKinds,
    core,
    moduleDeps,
    modulePresets = new Map(),
    modulePeers,
    channelOf,
    wsModuleName,
    engineName,
    dataOwners,
    moduleSources,
    unownableBecause,
    repoOf,
    dataPath,
    vars,
    moduleId,
    fail,
    warn,
  } = ctx

  // What a module may reach: its dependencies and, for a dependency that is a MODULE PRESET (CR-dt-008),
  // the preset's members, flattened through nested presets (a seen-set stops a ring).
  const reachCache = new Map<string, Set<string>>()
  const reachable = (m: string): Set<string> => {
    const cached = reachCache.get(m)
    if (cached) return cached
    const out = new Set<string>()
    const visit = (name: string) => {
      if (out.has(name)) return
      out.add(name)
      for (const member of Object.keys(modulePresets.get(name) ?? {})) visit(member)
    }
    for (const dep of moduleDeps.get(m) ?? []) visit(dep)
    reachCache.set(m, out)
    return out
  }

  // v1 is refused, every file at once
  const v1: string[] = []
  for (const group of groups.values()) for (const g of group) if (!isV2(g.doc)) v1.push(g.src.path)
  if (v1.length) fail(v1Refusal(v1.sort()))

  const typeNames = new Set([...groups.keys(), ...core])
  const allPeers = new Set([...modulePeers.values()].flat())
  const out = new Map<string, CompiledCollection>()
  const inert: SourceRef[] = []
  const moduleColls = new Map()
  const owners = new Map<string, string>() // collection -> owning module name

  const staged = new Map<
    string,
    {
      authored: AuthoredDescriptor
      group: DescriptorSource[]
      base: DescriptorSource
      overlays: DescriptorSource[]
      mixinSrcs: SourceRef[]
      where: string
    }
  >() // name -> { authored, group, base, overlays, mixinSrcs }
  for (const [name, group] of groups) {
    const bases = group.filter(g => g.doc.overlay !== true)
    // the workspace's own overlays apply last, so it has the final word over a package's (mergeOverlays.ts)
    const overlays = overlayOrder(
      group.filter(g => g.doc.overlay === true),
      channelOf,
      wsModuleName
    )
    const where = group.map(g => g.src.path).join(", ")
    // An overlay of a collection its module declares as a PEER applies while that collection is
    // installed and is inert while it is not. Its sources are still sources: they are recorded so
    // `dt status` does not call the workspace stale over them.
    if (!bases.length && overlays.every(g => (modulePeers.get(g.moduleName) ?? []).includes(name))) {
      inert.push(...group.map(g => g.src))
      continue
    }
    if (!bases.length)
      fail(
        `collection "${name}": every source declares \`overlay: true\` — no base found (${where}). Install the module that owns it, or declare "${name}" in this module's peer_collections so the overlay applies only while it is installed.`
      )
    if (bases.length > 1)
      fail(
        `name collision on collection "${name}"\n${bases.map(b => `    - ${b.src.path}`).join("\n")}\n  a second source of one collection must declare \`overlay: true\`.`
      )
    const base = bases[0]
    owners.set(name, base.moduleName)
    for (const o of overlays) {
      // the engine's collections are every module's, as a reference to one needs no declaration
      if (o.moduleName === base.moduleName || base.moduleName === engineName) continue
      const depends = (moduleDeps.get(o.moduleName) ?? []).includes(base.moduleName)
      const peer = (modulePeers.get(o.moduleName) ?? []).includes(name)
      if (!depends && !peer)
        fail(
          `${o.src.path}: an overlay of "${name}", but module "${o.moduleName}" neither depends on "${base.moduleName}" nor declares "${name}" in peer_collections — an overlay cannot compile without its base.`
        )
    }
    const mixed = new Map<DescriptorSource, AuthoredDescriptor>()
    const mixinSrcs: SourceRef[] = []
    for (const g of group) {
      const shape = shapeErrors(g.doc)
      if (shape.length) fail(`${g.src.path}:\n  ${shape.join("\n  ")}`)
      const { doc, errors, used } = mergeMixins(g.doc, mixins)
      if (errors.length) fail(`${g.src.path}:\n  ${errors.join("\n  ")}`)
      mixinSrcs.push(...used.map(id => mixins.get(id).src))
      mixed.set(g, doc)
    }
    // Which REPO holds the records is the base's to say: an overlay that moved them would make one
    // workspace's copy drift from the list every other workspace shares.
    for (const o of overlays)
      if (mixed.get(o)?.storage?.owner !== undefined)
        fail(
          `${o.src.path}: an overlay may not set storage.owner — which repo holds "${name}"'s records is declared by its base (${base.src.path})`
        )
    const authored = mergeOverlays(
      mixed.get(base),
      overlays.map(g => mixed.get(g))
    )
    const names = nameErrors(authored)
    if (names.length) fail(`collection "${name}" (${where}):\n  ${names.join("\n  ")}`)
    staged.set(name, { authored, group, base, overlays, mixinSrcs, where })
  }

  const storageEntries = []
  const wordEntries = []
  for (const [name, s] of staged) {
    const { authored, group, base, overlays, where } = s
    const a = authored.storage ?? {}
    // `storage.owner` on the descriptor wins; `owns_data: true` on the module only moves the default.
    const owner = a.owner ?? (dataOwners.has(base.moduleName) ? "module" : "workspace")
    let storagePath = a.path ?? defaultStoragePath(name, namespaces, dataPath)
    const runtime = runtimeKinds.has(storagePath)
    let repo = "."
    if (owner === "module" && !runtime) {
      const source = moduleSources.get(base.moduleName)
      const why = unownableBecause(source)
      if (why) fail(`collection "${name}" sets storage.owner: module, but ${why} (${where})`)
      const modRel = ctx.rel(source.root)
      if (modRel) storagePath = `${modRel}/${storagePath}`
      repo = repoOf(source.root)
    }
    // an env-pointed root: `storage.path: ${env:NAME}/…` is rendered HERE, per machine
    // The one renderer (`dt resolve`'s), never a second. ⚠ A template left unrendered compiled and
    // wrote into a literal `${env:NAME}/` folder inside the workspace, every verb reporting ✔ — so a
    // template that cannot render is stamped `unavailable` and every record verb refuses, and one
    // that renders outside the workspace is stamped `external`: its folder is outside every repo
    // here, which `dt commit` and `dt status` say rather than fail on.
    let external = false
    let unavailable = null
    const pointed = typeof a.path === "string" && a.path.includes("${")
    if (pointed) {
      const at = `collection "${name}": storage.path "${a.path}"`
      if (owner === "module")
        fail(
          `${at} is a template, so the records live in a per-machine folder — not in a module's clone; drop storage.owner: module (${where})`
        )
      if (a.under)
        fail(
          `${at} is a template, but a placed collection keeps its records inside its parent's folders — drop storage.under or the template (${where})`
        )
      const keys = [...a.path.matchAll(/\$\{env:([A-Za-z0-9_]*)\}/g)].map(m => m[1]).filter(Boolean)
      // Declared by the workspace or REQUESTED by a module (its `dreamteamer.vars`): the descriptor
      // itself is the explicit request to render, so an undeclared var warns the way an undeclared
      // request does — and renders — rather than refusing a module that forgot to list it.
      const declared = new Set<string>(vars.declared)
      for (const k of keys) {
        if (declared.has(k)) continue
        warn(
          `⚠ collection ${name}: storage.path reads \${env:${k}}, which no dreamteamer.vars declares — add it to module ${moduleId(base.moduleName)}'s dreamteamer.vars (or the workspace's) so .env.example names it`
        )
        declared.add(k)
      }
      let rendered = null
      try {
        rendered = renderTemplate(a.path, {
          env: vars.env,
          workspaceFolder: vars.workspaceFolder,
          declared: [...declared],
          secret: vars.secret,
        })
      } catch (e) {
        unavailable = e.message
        warn(
          `⚠ collection ${name}: storage.path ${a.path} cannot render on this machine — ${e.message}. Its records are unreachable here, and every record verb on ${name} refuses until ${keys.join(", ") || "it"} is set and the workspace recompiled — dt env set ${keys[0] ?? "<KEY>"}, then dt compile`
        )
      }
      if (rendered !== null) {
        if (rendered.includes("${"))
          fail(
            `${at} still holds "\${…}" after rendering — a storage path renders \${env:NAME}, \${workspaceFolder} and \${userHome}, nothing else (${where})`
          )
        const abs = path.resolve(vars.workspaceFolder, rendered)
        const inside = path.relative(vars.workspaceFolder, abs)
        if (inside === "") fail(`${at} renders to the workspace root itself — point it at a folder (${where})`)
        if (inside.startsWith("..") || path.isAbsolute(inside)) {
          storagePath = abs
          external = true
        } else storagePath = inside.split(path.sep).join("/") // inside the workspace: an ordinary root
      }
    }
    const bare = baseNameOf(name, namespaces)
    const sdefaults: Record<string, string> = {}
    if (a.path === undefined || storagePath !== a.path) sdefaults.path = storagePath
    if (a.format === undefined) sdefaults.format = "md"
    if (a.shape === undefined) sdefaults.shape = "file"
    if (a.suffix === undefined) sdefaults.suffix = singular(bare)
    const format = a.format ?? "md"
    if (format === "binary" && (a.shape ?? "file") === "folder")
      fail(
        `collection "${name}" is \`format: binary\` — one file per record, not a folder; drop \`shape: folder\` (${where})`
      )
    storageEntries.push({ name, path: storagePath, base: runtime ? "runtime" : "workspace" })
    // an opaque record's fields are the ones derived from the file itself
    const fields = { ...(authored.fields ?? {}) }
    if (format === "binary") {
      const declared = Object.keys(fields).filter(
        k => k !== "ext" && k !== "bytes" && fields[k]?.mirror_of === undefined
      ) // a mirror has its own refusal
      if (declared.length)
        fail(
          `collection "${name}" is \`format: binary\`, so a record is the file itself and has nowhere to store ${declared.map(k => `"${k}"`).join(", ")} — its fields are ext and bytes, read from the file. Drop the declared fields, or use format md and point a field at the file (${where})`
        )
      fields.ext ??= {
        type: "string",
        virtual: true,
        description: "The file's extension, lowercase and without the dot. Read from the file.",
      }
      fields.bytes ??= { type: "integer", virtual: true, description: "The file's size in bytes. Read from the file." }
    }
    const {
      fields: resolved,
      errors,
      warnings,
      defaults: fieldDefaults,
    } = resolveFields(fields, { name, collections: typeNames, peers: allPeers, runtime })
    if (errors.length) fail(`collection "${name}" (${where}):\n  ${errors.join("\n  ")}`)
    for (const w of warnings) warn(`⚠ collection ${name}: ${w}`)
    const constraints = authored.constraints ?? []
    const jsonSchema = toJsonSchema(resolved, { constraints, collections: typeNames })
    try {
      schemaAjv().compile(structuredClone(jsonSchema))
    } catch (e) {
      fail(`collection "${name}": its fields and constraints do not make a valid JSON Schema — ${e.message} (${where})`)
    }
    if (authored.ids?.pattern !== undefined) {
      if (typeof authored.ids.pattern !== "string")
        fail(`collection "${name}": ids.pattern must be a string (${where})`)
      try {
        patternRe(authored.ids.pattern)
      } catch (e) {
        fail(`collection "${name}": ids.pattern is not a valid regular expression — ${e.message} (${where})`)
      }
    }

    // who owns it, who overlays it, and the namespace it sits in
    const groupModules = [...new Set(group.map(g => g.moduleName))]
    const ownerId = moduleId(base.moduleName)
    if (authored.internal === true && ![engineName, wsModuleName].includes(base.moduleName)) {
      fail(
        `collection "${name}": \`internal: true\` is reserved for the engine's collections and the workspace module's — module ${ownerId} ships a domain collection (${where}).`
      )
    }
    const overlaidBy = [...new Set(overlays.map(o => moduleId(o.moduleName)))].filter(m => m !== ownerId).sort()
    const ns = namespaceOf(name, namespaces)
    const nsOwner = ns ? nsOwners.get(ns) : null
    if (nsOwner && !groupModules.includes(nsOwner) && !groupModules.some(m => reachable(m).has(nsOwner))) {
      fail(
        `collection "${name}" sits in namespace "${ns}", which module ${moduleId(nsOwner)} declares — ${groupModules.map(moduleId).join("/")} neither owns it nor depends on it.\n  dt set modules/${moduleId(groupModules[0])} dependencies=modules/${moduleId(nsOwner)}`
      )
    }
    for (const m of groupModules) {
      if (!moduleColls.has(m)) moduleColls.set(m, new Set())
      moduleColls.get(m).add(name)
    }

    // every target is owned, depended on, or declared a peer — judged per CONTRIBUTING source,
    // because the module that wrote a field is the one that must declare what it points at
    const referenced = new Set<string>()
    for (const g of group) {
      const own = g.doc.fields ?? {}
      const mixFields = (g.doc.mixins ?? []).flatMap(id => Object.entries(mixins.get(id)?.fields ?? {}))
      for (const [field, f] of [...Object.entries(own), ...mixFields]) {
        const targets = targetsOf(f)
        if (!targets) continue
        if (targets === "*") {
          if (g.moduleName !== wsModuleName && (channelOf.get(g.moduleName) ?? "inline") === "inline")
            warn(
              `⚠ collection ${name}: field "${field}" is \`type: reference\` outside the workspace module — an unverifiable cross-module surface; name the collections it may target`
            )
          continue
        }
        for (const t of targets) {
          referenced.add(t)
          if (
            core.has(t) ||
            owners.get(t) === g.moduleName ||
            groups.get(t)?.some(x => x.moduleName === g.moduleName && x.doc.overlay !== true)
          )
            continue
          const tOwner = owners.get(t)
          if (tOwner && reachable(g.moduleName).has(tOwner)) continue
          if ((modulePeers.get(g.moduleName) ?? []).includes(t)) continue
          if (g.moduleName === wsModuleName && tOwner) continue
          fail(
            `collection "${name}": field "${field}" (${g.src.path}) references "${t}", which module ${g.moduleName} neither owns nor declares.\n  ${tOwner ? `add "${tOwner}" to dreamteamer.dependencies, or "${t}" to dreamteamer.peer_collections if the module should work without it` : `add "${t}" to dreamteamer.peer_collections — no installed module provides it`}.`
          )
        }
      }
    }
    const unresolved = [...referenced].filter(t => !owners.has(t) && !core.has(t) && allPeers.has(t)).sort()

    // labels
    const title = authored.title ?? titleCase(bare)
    const singularWord = authored.singular ?? (ns ? `${ns}/${singular(bare)}` : singular(name))
    if (typeof singularWord !== "string" || !singularWord.trim())
      fail(`collection "${name}": \`singular\` must be a non-empty string`)
    wordEntries.push({ name, word: singularWord })
    if (authored.singular === undefined && !inflects(bare))
      warn(
        `⚠ collection ${name}: "${bare}" is not a plural the inflector knows, so its singular is the name itself — set \`singular\` if \`dt add\` should take another word`
      )
    const probe = ["title", "name", "subject"].find(f => resolved[f] && !resolved[f].virtual)
    const recordTitle = authored.record_title ?? `{{ ${probe ?? "id"} }}`

    if (!runtime && !String(authored.description ?? "").trim())
      warn(
        `⚠ collection ${name} has no description — the listing every session loads then says at most when to come to it, never what a record is`
      )
    // warned here, a violation in `dt check`: a refused compile would leave a workspace whose installed
    // modules are over the cap with no runtime at all
    const lineLength = collectionLineLength(authored)
    if (lineLength > COLLECTION_LINE_CAP)
      warn(
        `⚠ collection ${name}: description and use_when are ${lineLength} characters together, over ${COLLECTION_LINE_CAP} — they are its one line in every agent file, and dt check fails on it. Say what a record is and when to come here; how to write one belongs in a field's description`
      )
    const capital = startsCapitalised(authored.use_when)
    if (capital)
      warn(
        `⚠ collection ${name}: use_when starts with a capital ("${capital} …") and the listing prints "Use when " before it — start it in lower case, or put a word before a name`
      )
    if (authored.use_when && paraphrases(authored.description, authored.use_when))
      warn(
        `⚠ collection ${name}: use_when restates its description — name the SITUATION that brings a session here (search here first · capture here when), not the noun again`
      )

    const defaults: Descriptor["compiled"]["defaults"] = {}
    if (authored.title === undefined) defaults.title = title
    if (authored.singular === undefined) defaults.singular = singularWord
    if (authored.record_title === undefined) defaults.record_title = recordTitle
    if (Object.keys(sdefaults).length) defaults.storage = sdefaults
    // the layouts a surface draws when the descriptor names none
    const ddefaults: Record<string, { layout: string }> = {}
    if (authored.display?.list?.layout === undefined) ddefaults.list = { layout: "table" }
    if (authored.display?.record?.layout === undefined) ddefaults.record = { layout: "page" }
    defaults.display = ddefaults
    if (Object.keys(fieldDefaults).length) defaults.fields = fieldDefaults

    const doc = { ...authored }
    delete doc.mixins
    delete doc.overlay
    delete doc.fields // held once, resolved, in `compiled.fields`: `authoredFieldsOf` reads them back
    out.set(name, {
      doc,
      resolved,
      sources: [...group.map(g => g.src), ...s.mixinSrcs],
      compiled: {
        defaults,
        module: ownerId,
        repo,
        runtime,
        mirrors: [],
        overlaid_by: overlaidBy,
        unresolved_peers: unresolved,
        fields: resolved,
        injected: Object.keys(resolved).filter(k => !Object.hasOwn(authored.fields ?? {}, k)),
        json_schema: jsonSchema,
        ...(external ? { external: true } : {}),
        ...(unavailable ? { unavailable } : {}),
      },
      storage: { path: storagePath, format, shape: a.shape ?? "file", entry: a.entry, under: a.under, repo, runtime },
    })
  }

  for (const p of storageOverlaps(storageEntries)) fail(p)
  {
    const words = new Map()
    for (const { name } of wordEntries) words.set(name, name)
    for (const { name, word } of wordEntries) {
      if (word === name) continue
      const other = words.get(word)
      if (other && other !== name)
        fail(
          `collections "${name}" and "${other}" both answer to the word "${word}" (a name or a singular) — author \`singular:\` on one of them so \`dt add ${word}\` names exactly one collection`
        )
      words.set(word, name)
    }
  }

  relations(out, fail)
  placement(out, fail)

  for (const [, c] of out) c.doc = { ...c.doc, compiled: c.compiled }
  return { compiled: out, inert, moduleColls }
}

/**
 * Relations, from the one spelling: a field `mirror_of: f` with `type: O` on collection T is the
 * generated mirror of O's reference field `f`. The owner must exist and point at T; a scalar mirror
 * means the owner's reference is unique; the target must be able to hold a generated field.
 */
type Resolving = Pick<CompiledCollection, "storage" | "resolved" | "compiled">

function relations(out: Map<string, Resolving>, fail: (msg: string) => never) {
  for (const [tName, t] of out) {
    for (const [mName, m] of Object.entries(t.resolved)) {
      if (m.mirror_of === undefined) continue
      const owner = targetsOf(m)[0]
      const o = out.get(owner)
      if (!o) continue // an uninstalled peer: the mirror is inert until its owner is installed
      const f = o.resolved[m.mirror_of]
      const here = `${tName}.${mName}`,
        there = `${owner}.${m.mirror_of}`
      if (!f)
        fail(
          `collection "${tName}": field "${mName}" is the mirror of ${there}, but ${owner} has no field "${m.mirror_of}".`
        )
      const ft = targetsOf(f)
      if (!ft || ft === "*" || !ft.includes(tName))
        fail(`collection "${tName}": field "${mName}" is the mirror of ${there}, which does not reference ${tName}.`)
      if (!m.many && !(f.unique && !f.many))
        fail(
          `collection "${tName}": field "${mName}" is a SCALAR mirror, so ${there} must be a unique scalar reference — declare \`unique: true\` on ${there}, or make ${here} \`many: true\`.`
        )
      if (m.many && f.unique && !f.many)
        fail(
          `collection "${tName}": ${there} is unique, so each ${tName} record has at most one — make ${here} scalar (drop \`many\`).`
        )
      if (f.on_delete === "set-null" && f.many && (f.minItems ?? 0) > 1)
        fail(
          `collection "${owner}": field "${m.mirror_of}" declares minItems: ${f.minItems} — on_delete: set-null removes ONE entry per deleted record, so it would leave a list shorter than its own minimum. Use restrict, or drop minItems.`
        )
      if (t.storage.format === "binary")
        fail(
          `collection "${tName}": field "${mName}" is a mirror, but ${tName}'s records are opaque files — there is no frontmatter to hold a generated field.`
        )
      if (t.storage.runtime)
        fail(
          `collection "${tName}": field "${mName}" is a mirror, but ${tName}'s records are compiled sources — the store would write into .dreamteamer/, which the next compile overwrites.`
        )
      if (t.storage.format === "md" && !Object.values(t.resolved).some(x => x.body))
        fail(
          `collection "${tName}": field "${mName}" is a mirror, but ${tName} declares no body field — a mirror write would rebuild the file from its fields and erase any prose it holds. Declare one (\`notes: { type: markdown, body: true }\`).`
        )
      if (t.storage.repo !== o.storage.repo)
        fail(
          `collection "${tName}": field "${mName}" mirrors ${there} across two git repos — one commit cannot span them. Drop the mirror.`
        )
      t.compiled.mirrors.push(mName)
    }
  }
}

/** Relationship-based storage: a collection whose records live inside the folder of their parent. */
function placement(out: Map<string, CompiledCollection>, fail: (msg: string) => never): void {
  const claims = new Map()
  for (const [name, c] of out) {
    if (c.storage.format === "csv") rowCollection(name, c, fail)
    const under = c.storage.under
    if (!under) continue
    const where = `collection "${name}": storage.under`
    const bad = subpathProblem(under.subfolder)
    if (bad) fail(`${where}.subfolder ${bad}`)
    if (c.storage.format === "binary")
      fail(
        `${where}: this collection is format: binary — an opaque record is not placed under a parent; keep it in its own folder`
      )
    if (c.storage.shape === "folder")
      fail(
        `${where}: this collection is shape: folder — a folder record is not placed under a parent; keep it in its own folder`
      )
    const f = c.resolved[under.parent]
    const targets = targetsOf(f)
    if (!targets || targets === "*" || targets.length !== 1 || f.many)
      fail(`${where}.parent "${under.parent}" must be a scalar reference to exactly one collection`)
    const parentName = targets[0]
    const p = out.get(parentName)
    if (!p)
      fail(
        `${where}: parent collection "${parentName}" is not installed — a record cannot live inside a folder nothing provides`
      )
    if (p.storage.under)
      fail(`${where}: "${parentName}" is itself stored under another collection — one level is supported`)
    if (p.storage.format === "csv")
      fail(
        `${where}: "${parentName}" is \`format: csv\` — a row has no folder to hold another collection's records; keep ${name} in its own folder`
      )
    if (p.storage.shape !== "folder")
      fail(
        `${where}: "${parentName}" is not shape: folder — a record can only live INSIDE a parent that is a folder (storage: { shape: folder, entry: <file> } on ${parentName})`
      )
    if (p.storage.repo !== c.storage.repo)
      fail(`${where}: "${parentName}" lives in another git repo — a record and the folder it sits in must share one`)
    if (p.storage.entry && under.subfolder.split("/")[0] === p.storage.entry)
      fail(
        `${where}.subfolder "${under.subfolder}" collides with ${parentName}'s entry file "${p.storage.entry}" — pick a folder name`
      )
    const siblings = claims.get(parentName) ?? []
    for (const s of siblings) {
      if (
        s.path === under.subfolder ||
        s.path.startsWith(under.subfolder + "/") ||
        under.subfolder.startsWith(s.path + "/")
      ) {
        fail(
          `collections "${s.name}" and "${name}" both store records under ${parentName}/<id>/${s.path} — one would index the other's files; give each its own folder`
        )
      }
    }
    claims.set(parentName, [...siblings, { path: under.subfolder, name }])
    // nested ids begin with the parent's id, so every id template must open with it
    if (under.id === "nested") {
      const from = [c.doc.ids?.from ?? []].flat()
      const lead = new RegExp(`^\\{\\{\\s*${under.parent}\\s*\\|\\s*basename\\s*\\}\\}/`)
      if (!from.length || from.some(t => !lead.test(String(t))))
        fail(
          `${where}.id is nested, so every ids.from template must open with \`{{ ${under.parent} | basename }}/\` — the id begins with the parent's id`
        )
    }
    c.compiled.under_collection = parentName
  }
}

/**
 * What a row collection (`format: csv`) cannot be: each record is one row of a file its id names, so
 * nothing that needs a record to be a file or a folder of its own applies. Refused rather than
 * ignored, so a descriptor never promises what its records cannot do.
 */
function rowCollection(name: string, c: CompiledCollection, fail: (msg: string) => never): void {
  const at = `collection "${name}" is \`format: csv\`: each record is one row of a file its id names (<file>/<row>)`
  if (c.storage.shape === "folder") fail(`${at} — a row has no folder of its own; drop \`shape: folder\``)
  if (c.storage.under) fail(`${at} — a row is not placed inside a parent's folder; drop \`storage.under\``)
  const body = Object.entries(c.resolved).find(([, f]) => f.body)
  if (body)
    fail(
      `${at} — field "${body[0]}" is a body, and prose stays one file per record; drop \`body\`, or keep the collection \`format: md\``
    )
  for (const key of ["accept", "max_bytes"] as const)
    if (c.doc.storage?.[key] !== undefined)
      fail(`${at} — \`storage.${key}\` checks a binary record's file, and a row is not a file; drop it`)
}

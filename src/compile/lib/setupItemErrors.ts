import type { SetupInput } from "../../types.ts"

/** One declaration of an item, as compile read it from a package's `env-items/` folder. */
export interface ItemSource {
  /** the file's stem: the key in capitals, or a lowercase slug */
  id: string
  /** the package that ships it */
  module: string
  /** its workspace-relative path, for a message that names both files */
  file?: string
  fields: Record<string, unknown>
}

/** A package as the item rules see it: its name, short id, version and the keys its manifest declares. */
export interface ItemPackage {
  name: string
  id: string
  version?: string
  env: string[]
  vars: string[]
}

/**
 * Programs no permission item may name, whatever the module builds: a grant to one of them hands the
 * whole machine to anything that runs inside it — a terminal, a shell, an editor, an interpreter, node,
 * an Electron host, the desktop app, an agent harness. Compared lowercase, without `.app`/`.exe` and a
 * trailing version (`python3.12`). The allow rule (`grants_to` is a `builds` of the same package) is the
 * first guard; this list is the second.
 */
const REFUSED = new Set(
  (
    "terminal iterm iterm2 warp alacritty kitty wezterm ghostty hyper tabby konsole xterm gnome-terminal " +
    "sh bash zsh fish dash ksh csh tcsh pwsh powershell cmd " +
    "code cursor windsurf zed vim nvim emacs nano subl xcode " +
    "python ruby perl php osascript java lua deno bun node nodejs electron " +
    "dreamteamer dreamteamer-desktop claude codex gemini aider"
  ).split(" ")
)
const refusedProgram = (name: string): boolean =>
  REFUSED.has(
    name
      .toLowerCase()
      .replace(/\.(app|exe)$/, "")
      .replace(/[\d.]+$/, "")
  )

/** The fields no built-in probe reads: legal only on an item whose unit check reads them. */
const UNPROBED = ["min_version"]

/** A key item's id is the key (ESI D17); any other item's a lowercase slug. */
export const KEY_ID = /^[A-Z][A-Z0-9_]*$/
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/

/**
 * What every declaration of one id must say alike (ESI D18, `performer` from the env revision's review;
 * `scope` from cr-dt-012, where `dt env set` writes the key with no flag).
 */
const AGREE = [
  "kind",
  "input",
  "values",
  "default",
  "secret",
  "scope",
  "outside_workspace",
  "owner_only",
  "local",
  "tool",
  "os",
  "arch",
  "download",
  "builds",
  "grant",
  "grants_to",
  "performer",
]
/** Taken from the first module in id order; a declaration that words them otherwise is warned, not refused. */
const TEXT = ["name", "description", "docs", "instructions"]
/** Built from every declaration, never copied from one. */
const BUILT = ["env", "check", "unit", "needed", "needed_by", "depends_on", "reference", ...TEXT]

/** A field's value as two declarations are compared: an unstated `scope` is its default, `user`. */
const stated = (fields: Record<string, unknown>, k: string): unknown =>
  k === "scope" ? (fields.scope ?? "user") : fields[k]

const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
      : x
  ) ?? "null"

/**
 * The compile rules of `env` (cr-dt-011), then the record each id compiles to. The rules: the id's case
 * (a key in capitals, else a slug; never `env` in a source; never two ids equal but for case), the owner's
 * kind, the grant, a download's four facts, fields no probe reads, one declaration per requirement, unit
 * membership, the synthesized unit's claimed id, a key declared in two places, and one id across
 * modules (ESI D18): the must-agree fields agree, at most one action. Every message names the item.
 *
 * The record merges every declaration of its id: `modules` (package names in module order) with `units`
 * aligned to them, `unit` from the declaration with the action (else the first), one `{unit, check}` per
 * declaration naming a check, `needed` required if any, `needed_by` and `depends_on` united, `reference`
 * only if every declaration sets it, and the text of the first module. Pure: compile hands it every
 * installed package's items, every loaded unit, every package's manifest keys, and the packages the
 * last compile held (`before`), so a refusal across packages names the incoming one (ESI D9).
 */
export function setupItemErrors(
  items: ItemSource[],
  units: { id: string; module: string; inputs?: SetupInput[] }[],
  packages: ItemPackage[],
  before: Set<string> | null = null
): { errors: string[]; warnings: string[]; records: Map<string, Record<string, unknown>> } {
  const errors: string[] = [],
    warnings: string[] = []
  const at = (i: ItemSource): string => `env/${i.id}`
  const unitsOf = (pkg: string) => units.filter(u => u.module === pkg)
  const modId = (name: string): string => packages.find(p => p.name === name)?.id ?? name.replace(/^@[^/]+\//, "")
  const versioned = (n: string): string => {
    const v = packages.find(x => x.name === n)?.version
    return v ? `${n}@${v}` : n
  }
  const fileOf = (i: ItemSource): string => `${i.file ?? `${i.module}/env-items/${i.id}.item.yaml`} (${i.module})`
  // the package the last compile did not hold is the incoming one — to stay off, and to fix
  const incomingOf = (a: string, b: string): string => (before?.has(b) && !before.has(a) ? a : b)
  // a package with no unit gets one, for all its items: the id one of them names, else its short name
  const synthesized = new Map<string, string>()
  for (const p of packages) {
    const mine = items.filter(i => i.module === p.name)
    if (!mine.length || unitsOf(p.name).length) continue
    const named = [...new Set(mine.map(i => i.fields.unit).filter(u => u !== undefined))]
    if (named.length > 1)
      errors.push(
        `${p.name}: its setup items name units ${named.join(", ")} — a package with no unit gets one, so they name one id`
      )
    synthesized.set(p.name, String(named[0] ?? p.id))
  }
  // how a package-crossing refusal ends (ESI D9): nothing changed, the incoming version to stay on, its author
  const stayOn = (a: string, b: string, fix: string): string => {
    const incoming = incomingOf(a, b)
    const v = packages.find(p => p.name === incoming)?.version
    return `nothing was changed; stay on the ${incoming} version installed before${v ? ` (not ${v})` : ""}, and ask its author to ${fix}`
  }
  const unitOf = new Map<ItemSource, string | undefined>()
  const checks = new Map<string, ItemSource>()
  const folded = new Map<string, ItemSource>()
  for (const i of items) {
    const f = i.fields
    // an item is named by its ref; an id several packages declare also by the package
    const shared = items.some(o => o.id === i.id && o.module !== i.module)
    const say = (m: string): number => errors.push(`${at(i)}${shared ? ` (${i.module})` : ""}: ${m}`)
    const pkg = packages.find(p => p.name === i.module)
    const isKey = KEY_ID.test(i.id)
    if (!isKey && !SLUG.test(i.id))
      say("its file is named <id>.item.yaml, the id a key in capitals (FILES_FOLDER) or a lowercase slug (ffmpeg)")
    else if (f.kind === "env-var" && !isKey)
      say(`an env-var item is named exactly its key, in capitals — ${i.id.toUpperCase().replace(/-/g, "_")}.item.yaml`)
    else if (isKey && f.kind !== "env-var" && f.kind !== "path")
      say(`a ${f.kind} item is named a lowercase slug — only a key's item is named in capitals`)
    if (f.env !== undefined) say("env is never written in a source — the id is the key, and compile writes env from it")
    const twin = folded.get(i.id.toLowerCase())
    if (twin && twin.id !== i.id && twin.module === i.module)
      say(`its id differs from env/${twin.id} only in case — a case-folding disk holds one`)
    else if (twin && twin.id !== i.id) {
      // across packages the refusal is the install's (ESI D9): both packages, the incoming one to stay on
      const [held, incoming] = incomingOf(twin.module, i.module) === i.module ? [twin, i] : [i, twin]
      errors.push(
        `env/${incoming.id} of ${incoming.module}: its id differs from env/${held.id} of ${held.module} only in case — a case-folding disk holds one; ${stayOn(held.module, incoming.module, "rename its id")}`
      )
    }
    if (!twin) folded.set(i.id.toLowerCase(), i)
    if (f.kind === "permission") {
      if (f.performer !== undefined && f.performer !== "owner")
        say(`a permission is the owner's act — performer must be owner (got ${f.performer})`)
      if (f.action !== undefined) say(`a permission names no action: nothing runs for it, the owner grants it`)
      const to = f.grants_to
      if (typeof to !== "string" || !f.grant)
        say("a permission names its grant and the one program it grants (grants_to)")
      else if (/[/\\]/.test(to)) say(`grants_to is a program's file name, never a path (got ${to})`)
      else if (refusedProgram(to))
        say(
          `grants_to ${to} is refused: a grant never goes to a terminal, shell, editor, interpreter, node, an Electron host, the desktop app or an agent harness`
        )
      else if (!items.some(o => o.module === i.module && o.fields.kind === "cache" && o.fields.builds === to))
        say(`grants_to ${to} is not the builds of a cache item of ${i.module} — a module grants only what it builds`)
    } else {
      if (f.performer === "owner") say("only a permission is the owner's act")
      for (const k of ["grant", "grants_to"]) if (f[k] !== undefined) say(`${k} belongs to a permission item`)
    }
    if (f.builds !== undefined && f.kind !== "cache") say("builds belongs to a cache item")
    const effects = Array.isArray(f.effects) ? (f.effects as { kind?: string }[]) : []
    if (f.kind === "cache" && effects.some(e => e?.kind === "download")) {
      const d = (f.download ?? {}) as Record<string, unknown>
      const lacks = ["source", "size", "licence"].filter(k => !d[k])
      if (!d.revision && !d.checksum) lacks.push("revision or checksum")
      if (lacks.length)
        say(
          `a download states its source, size, revision or checksum, and licence — download lacks ${lacks.join(", ")}`
        )
    }
    if (f.check === undefined)
      for (const k of UNPROBED)
        if (f[k] !== undefined) say(`${k} is read by no probe — legal only with a check that reads it`)
    const own = unitsOf(i.module)
    const unitId = own.length
      ? ((f.unit as string | undefined) ?? (own.length === 1 ? own[0].id : undefined))
      : synthesized.get(i.module)
    unitOf.set(i, unitId)
    if (own.length > 1 && f.unit === undefined)
      say(`${i.module} ships several setup units (${own.map(u => u.id).join(", ")}) — name one in unit`)
    const unit = own.find(u => u.id === unitId)
    if (own.length && unitId && !unit)
      say(`unit ${unitId} is no setup unit of ${i.module} (${own.map(u => u.id).join(", ")})`)
    if (isKey && (f.kind === "env-var" || f.kind === "path")) {
      const input = unit?.inputs?.find(x => x.env === i.id)
      if (input) say(`${i.id} is also input ${input.id} of unit ${unit.id} — a requirement is declared once`)
      const where = (["env", "vars"] as const).find(k => pkg?.[k].includes(i.id))
      if (where) say(`${i.id} is also in ${i.module}'s package.json dreamteamer.${where} — declare it once`)
    }
    if (typeof f.check === "string") {
      const key = `${unitId}\0${f.check}`
      if (checks.has(key))
        say(
          `check ${f.check} of unit ${unitId} is already named by ${at(checks.get(key))} — one check covers one requirement`
        )
      checks.set(key, i)
      if (!own.length)
        warnings.push(`${at(i)}: names check ${f.check}, but ${i.module} ships no setup unit — it reads no evidence`)
    }
  }
  // the synthesized units claim their ids in the registry every unit id is in
  const claimed = new Map(units.map(u => [u.id, u.module]))
  for (const [name, id] of synthesized) {
    const by = claimed.get(id)
    if (by) {
      const incoming = before?.has(name) && !before.has(by) ? by : name
      const shipsUnit = unitsOf(incoming).length > 0
      const claimants =
        incoming === name
          ? `${by} and by the setup items of ${versioned(name)}`
          : `the setup items of ${name} and by ${shipsUnit ? "" : "the setup items of "}${versioned(by)}`
      errors.push(
        `setup unit "${id}" is claimed by ${claimants} — nothing was changed; stay on the ${incoming} version installed before, and ask its author to ${shipsUnit ? "give its setup unit another id" : "set unit: on its items"}`
      )
    }
    claimed.set(id, name)
  }
  // one record per id, from every declaration of it, in module order (ESI D18)
  const records = new Map<string, Record<string, unknown>>()
  const byId = new Map<string, ItemSource[]>()
  for (const i of items) (byId.get(i.id) ?? byId.set(i.id, []).get(i.id)).push(i)
  for (const [id, all] of byId) {
    const decls = [...all].sort(
      (a, b) => modId(a.module).localeCompare(modId(b.module)) || a.module.localeCompare(b.module)
    )
    const [first] = decls
    for (const d of decls.slice(1)) {
      const differs = (k: string) => canon(stated(d.fields, k)) !== canon(stated(first.fields, k))
      for (const k of AGREE.filter(differs))
        errors.push(
          `env/${id}: ${k} differs between ${fileOf(first)} and ${fileOf(d)} — one id is one requirement, declared alike by every module; ${stayOn(first.module, d.module, "rename its id or match the declaration")}`
        )
      for (const k of TEXT.filter(differs))
        warnings.push(
          `env/${id}: ${k} differs between ${fileOf(first)} and ${fileOf(d)} — the record takes ${first.module}'s`
        )
    }
    const acting = decls.filter(d => d.fields.action !== undefined)
    if (acting.length > 1)
      errors.push(
        `env/${id}: two declarations name an action — ${acting.map(d => `${d.module} (unit ${unitOf.get(d)})`).join(" and ")}; one requirement has one action; ${stayOn(acting[0].module, acting[1].module, "drop the action or rename its id")}`
      )
    const performer = acting[0] ?? first
    const union = (k: string): string[] => [
      ...new Set(decls.flatMap(d => (Array.isArray(d.fields[k]) ? (d.fields[k] as string[]) : []))),
    ]
    const r: Record<string, unknown> = {}
    for (const k of TEXT) if (first.fields[k] !== undefined) r[k] = first.fields[k]
    for (const [k, v] of Object.entries(performer.fields)) if (!BUILT.includes(k)) r[k] = v
    // a scope any declaration states stays on the record (they agree, above), so compile's shared-key
    // check compares it with a package.json entry whatever the order of the modules' names
    const scoped = decls.find(d => d.fields.scope !== undefined)
    if (r.scope === undefined && scoped) r.scope = scoped.fields.scope
    if (KEY_ID.test(id) && (first.fields.kind === "env-var" || first.fields.kind === "path")) r.env = id
    r.needed = decls.some(d => (d.fields.needed ?? "required") === "required") ? "required" : "optional"
    for (const k of ["needed_by", "depends_on"]) if (union(k).length) r[k] = union(k)
    if (decls.every(d => d.fields.reference === true)) r.reference = true
    r.modules = decls.map(d => d.module)
    r.units = decls.map(d => unitOf.get(d))
    r.unit = unitOf.get(performer)
    const named = decls.filter(d => typeof d.fields.check === "string")
    if (named.length) r.checks = named.map(d => ({ unit: unitOf.get(d), check: d.fields.check }))
    records.set(id, r)
  }
  return { errors, warnings, records }
}

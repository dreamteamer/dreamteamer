import type { SetupInput } from "../../types.ts"

/** A setup item as compile read it from a package's `env-setup-items/` folder. */
export interface ItemSource {
  /** `<module>/<name>` */
  id: string
  /** the package that ships it */
  module: string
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

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/

/**
 * The compile rules of `env-setup-items` (cr-dt-011): the owner's kind, the grant, a download's four
 * facts, fields no probe reads, one declaration per requirement, unit membership, the synthesized unit's
 * claimed id, and a key declared in two places. Every message names the item. Pure: compile hands it
 * every installed package's items, every loaded unit, every package's manifest keys, and the packages
 * the last compile held (`before`), so a claim refusal names the incoming package (ESI D9).
 */
export function setupItemErrors(
  items: ItemSource[],
  units: { id: string; module: string; inputs?: SetupInput[] }[],
  packages: ItemPackage[],
  before: Set<string> | null = null
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [],
    warnings: string[] = []
  const at = (i: ItemSource): string => `env-setup-items/${i.id}`
  const unitsOf = (pkg: string) => units.filter(u => u.module === pkg)
  const checks = new Map<string, ItemSource>(),
    keys = new Map<string, ItemSource>()
  for (const i of items) {
    const f = i.fields
    const say = (m: string): number => errors.push(`${at(i)}: ${m}`)
    const pkg = packages.find(p => p.name === i.module)
    if (!SLUG.test(i.id.split("/").pop()))
      say("its file is named <name>.env-setup-item.yaml, the name lowercase words joined by hyphens")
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
    const unitId = (f.unit as string | undefined) ?? (own.length === 1 ? own[0].id : undefined)
    if (own.length > 1 && f.unit === undefined)
      say(`${i.module} ships several setup units (${own.map(u => u.id).join(", ")}) — name one in unit`)
    const unit = own.find(u => u.id === unitId)
    if (own.length && unitId && !unit)
      say(`unit ${unitId} is no setup unit of ${i.module} (${own.map(u => u.id).join(", ")})`)
    if (typeof f.env === "string") {
      const input = unit?.inputs?.find(x => x.env === f.env)
      if (input) say(`${f.env} is also input ${input.id} of unit ${unit.id} — a requirement is declared once`)
      const where = (["env", "vars"] as const).find(k => pkg?.[k].includes(f.env as string))
      if (where) say(`${f.env} is also in ${i.module}'s package.json dreamteamer.${where} — declare it once`)
      const prev = keys.get(f.env)
      const shape = (x: ItemSource) =>
        JSON.stringify(["input", "default", "values", "performer"].map(k => x.fields[k] ?? null))
      if (prev && shape(prev) !== shape(i))
        say(
          `${f.env} is declared again by ${at(prev)} with another input, default, values or performer — they must agree`
        )
      keys.set(f.env as string, prev ?? i)
    }
    if (typeof f.check === "string") {
      const key = `${unitId}\0${f.check}`
      if (checks.has(key))
        say(`check ${f.check} is already named by ${at(checks.get(key))} — one check covers one requirement`)
      checks.set(key, i)
      if (!own.length)
        warnings.push(`${at(i)}: names check ${f.check}, but ${i.module} ships no setup unit — it reads no evidence`)
    }
  }
  // the synthesized unit: a package with items and no unit gets one, claimed like any unit id
  const claimed = new Map(units.map(u => [u.id, u.module]))
  for (const p of packages) {
    const mine = items.filter(i => i.module === p.name)
    if (!mine.length || unitsOf(p.name).length) continue
    const named = [...new Set(mine.map(i => i.fields.unit).filter(u => u !== undefined))]
    if (named.length > 1)
      errors.push(
        `${p.name}: its setup items name units ${named.join(", ")} — a package with no unit gets one, so they name one id`
      )
    const id = String(named[0] ?? p.id)
    const by = claimed.get(id)
    if (by) {
      // the incoming package is the one the last compile did not hold; it is the one to stay off and to fix
      const incoming = before?.has(p.name) && !before.has(by) ? by : p.name
      const versioned = (n: string): string => {
        const v = packages.find(x => x.name === n)?.version
        return v ? `${n}@${v}` : n
      }
      const shipsUnit = unitsOf(incoming).length > 0
      const claimants =
        incoming === p.name
          ? `${by} and by the setup items of ${versioned(p.name)}`
          : `the setup items of ${p.name} and by ${shipsUnit ? "" : "the setup items of "}${versioned(by)}`
      errors.push(
        `setup unit "${id}" is claimed by ${claimants} — nothing was changed; stay on the ${incoming} version installed before, and ask its author to ${shipsUnit ? "give its setup unit another id" : "set unit: on its items"}`
      )
    }
    claimed.set(id, p.name)
  }
  return { errors, warnings }
}

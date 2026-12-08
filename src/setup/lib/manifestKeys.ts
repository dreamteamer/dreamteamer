/** One `dreamteamer.env` / `dreamteamer.vars` entry, normalised: a bare name reads as `{ name, scope: "user" }`. */
export interface ManifestKey {
  name: string
  description?: string
  example?: string
  scope: "user" | "workspace"
  secret?: boolean
  input?: "string" | "path" | "rows" | "secret-path"
}

const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/
const INPUTS = new Set(["string", "path", "rows", "secret-path"])

/**
 * THE normaliser of manifest entries (cr-dt-012, ENV D24): every engine reader of `dreamteamer.env` and
 * `dreamteamer.vars` goes through it, so a unit input naming an object-entry key validates, plans and
 * writes as it does for a string entry. An entry that is neither an identifier nor an object with one is
 * skipped here; compile is where it is refused, by name.
 */
export function manifestKeys(entries: unknown): ManifestKey[] {
  if (!Array.isArray(entries)) return []
  const out: ManifestKey[] = []
  for (const e of entries) {
    if (typeof e === "string") {
      if (KEY.test(e)) out.push({ name: e, scope: "user" })
      continue
    }
    if (!e || typeof e !== "object" || Array.isArray(e)) continue
    const o = e as Record<string, unknown>
    if (typeof o.name !== "string" || !KEY.test(o.name)) continue
    out.push({
      name: o.name,
      ...(o.description !== undefined ? { description: String(o.description) } : {}),
      ...(o.example !== undefined ? { example: String(o.example) } : {}),
      scope: o.scope === "workspace" ? "workspace" : "user",
      ...(typeof o.secret === "boolean" ? { secret: o.secret } : {}),
      ...(typeof o.input === "string" && INPUTS.has(o.input) ? { input: o.input as ManifestKey["input"] } : {}),
    })
  }
  return out
}

/** The key names alone, for a reader that wants the declared set. */
export const manifestNames = (entries: unknown): string[] => manifestKeys(entries).map(k => k.name)

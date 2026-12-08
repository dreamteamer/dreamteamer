import type { AuthoredDescriptor, Field } from "../../types.ts"

/** A field refined by an overlay: the overlay's keys win, `display` merged key by key. */
function refineField(f: Field, by: Partial<Field>): Field {
  const out = { ...f, ...by }
  if (f?.display && by?.display) out.display = { ...f.display, ...by.display }
  return out
}

/**
 * A base and its overlays as ONE v2 descriptor: overlay fields inserted before the body,
 * constraints concatenated, every other key overlay-wins key by key (display per sub-block).
 */
export function mergeOverlays(base: AuthoredDescriptor, overlays: Partial<AuthoredDescriptor>[]): AuthoredDescriptor {
  const out = structuredClone(base)
  for (const o of overlays) {
    // a field already present — from the base OR an earlier overlay — is refined in place, key by key
    // (its `display` too); a new one goes in before the body field
    const own = Object.entries(out.fields ?? {}).map(([k, f]): [string, Field] => [
      k,
      k in (o.fields ?? {}) ? refineField(f, o.fields[k]) : f,
    ])
    const bodyAt = own.findIndex(([, f]) => f?.body)
    const add = Object.entries(o.fields ?? {}).filter(([k]) => !(k in (out.fields ?? {})))
    out.fields = Object.fromEntries(
      bodyAt < 0 ? [...own, ...add] : [...own.slice(0, bodyAt), ...add, ...own.slice(bodyAt)]
    )
    if (o.constraints) out.constraints = [...(out.constraints ?? []), ...o.constraints]
    if (o.display) {
      out.display ??= {}
      for (const [b, v] of Object.entries<Record<string, unknown>>(o.display))
        out.display[b] = { ...(out.display[b] ?? {}), ...v }
    }
    for (const [k, v] of Object.entries(o))
      if (!["name", "overlay", "fields", "constraints", "display", "mixins"].includes(k)) out[k] = structuredClone(v)
  }
  delete out.overlay
  return out
}

/**
 * THE ORDER OVERLAYS APPLY IN, later winning: a package's first, then the workspace's own modules, the workspace
 * module last. A workspace that refines a collection or a view it installed must have the final word over every
 * package that refines it too: a list's sort saved from the app into the workspace module lost to an installed
 * module's overlay of the same collection, because overlays applied in discovery order (inline modules before
 * packages), and the save said "saved" while nothing changed. Stable within a rank.
 */
export function overlayOrder<T extends { moduleName: string }>(
  overlays: readonly T[],
  channelOf: ReadonlyMap<string, string>,
  wsModuleName: string | undefined
): T[] {
  const rank = (o: T) => (o.moduleName === wsModuleName ? 2 : channelOf.get(o.moduleName) === "inline" ? 1 : 0)
  return overlays
    .map((o, i) => ({ o, i }))
    .sort((a, b) => rank(a.o) - rank(b.o) || a.i - b.i)
    .map(x => x.o)
}

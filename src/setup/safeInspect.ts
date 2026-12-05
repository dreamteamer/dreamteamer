import type { SetupCheck, SetupContext, SetupUnit } from "../types.ts"
import { CHECK_STATUSES } from "./consts.ts"
import { redact } from "./lib/redact.ts"

/** A check's severity, for two rows with one id: the design's status order, an unknown status worst. */
const rank = (c: SetupCheck): number => {
  const at = CHECK_STATUSES.indexOf(c.status)
  return at === -1 ? CHECK_STATUSES.length : at
}

/**
 * A unit's checks, never a throw: a thrown error is one blocked row, redacted; an inspect that hands back a
 * Promise (a plain function wrapping an async body — the load-time rule only sees an AsyncFunction) is a
 * blocked row naming the fix, never "no evidence". `dt doctor` reads through it too.
 *
 * A check id reported twice is one row, in its worse state, so every verb reads the same.
 */
export function safeInspect(unit: SetupUnit, ctx: SetupContext): SetupCheck[] {
  let r: ReturnType<SetupUnit["inspect"]>
  try {
    r = unit.inspect(ctx)
  } catch (e) {
    return [{ id: `${unit.id}.inspect`, status: "blocked", title: "inspect", detail: redact(e?.message) }]
  }
  // a plain function may still hand back a Promise; its rejection is swallowed, never left unhandled
  const thenable = r as { then?: (ok: null, fail: () => void) => unknown } | null | undefined
  if (typeof thenable?.then === "function") {
    thenable.then(null, () => {})
    return [
      {
        id: `${unit.id}.inspect`,
        status: "blocked",
        title: "inspect",
        detail: "inspect returned a Promise — dt status reads it without awaiting; make it synchronous",
      },
    ]
  }
  const checks = Array.isArray(r?.checks) ? r.checks : []
  const byId = new Map<string, SetupCheck>()
  for (const c of checks) if (!byId.has(c?.id) || rank(c) > rank(byId.get(c?.id))) byId.set(c?.id, c)
  return byId.size === checks.length ? checks : [...byId.values()]
}

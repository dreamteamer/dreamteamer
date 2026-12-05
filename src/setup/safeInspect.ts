import vm from "node:vm"
import type { SetupCheck, SetupContext, SetupUnit } from "../types.ts"
import { CHECK_STATUSES, DID_NOT_ANSWER, INSPECT_BOUND_MS } from "./consts.ts"
import { redact } from "./lib/redact.ts"

/** Units that did not answer, by workspace and id, with when: not asked again for a minute (one wait per read). */
const silent = new Map<string, number>()
const RETRY_MS = 60_000
const call = vm.createContext({ f: null as (() => unknown) | null })
const bounded = new vm.Script("f()")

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
 * A package's inspect runs under a bound (INSPECT_BOUND_MS): past it, the run is stopped and the unit is
 * one blocked row that says it did not answer, so a late answer never reads ready, and every read in the
 * next minute takes that row without asking again. A check id reported twice is one row, in its worse
 * state, so every verb reads the same. A unit the engine wraps with its items is engine code: its own
 * call to the package's inspect is the bounded one.
 */
export function safeInspect(unit: SetupUnit & { items?: unknown[] }, ctx: SetupContext): SetupCheck[] {
  const key = `${ctx.root}\0${unit.id}`
  const quiet: SetupCheck = { id: `${unit.id}.inspect`, status: "blocked", title: "inspect", detail: DID_NOT_ANSWER }
  if (Date.now() - (silent.get(key) ?? -Infinity) < RETRY_MS) return [quiet]
  let r: ReturnType<SetupUnit["inspect"]>
  try {
    if (unit.items) r = unit.inspect(ctx)
    else {
      call.f = () => unit.inspect(ctx)
      r = bounded.runInContext(call, { timeout: INSPECT_BOUND_MS }) as typeof r
    }
  } catch (e) {
    if (e?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
      silent.set(key, Date.now())
      return [quiet]
    }
    return [{ id: `${unit.id}.inspect`, status: "blocked", title: "inspect", detail: redact(e?.message) }]
  } finally {
    call.f = null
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

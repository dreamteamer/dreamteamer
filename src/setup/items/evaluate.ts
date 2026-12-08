import type { SetupCheck } from "../../types.ts"
import { CHECK_STATUSES, DID_NOT_ANSWER } from "../consts.ts"
import { isSecret } from "../lib/secretKeys.ts"
import type { Evaluation, Item, ItemFields, Platform } from "./types.ts"

const declOf = (f: ItemFields) => ({
  ...(typeof f.secret === "boolean" ? { secret: f.secret } : {}),
  input: f.input ?? (f.kind === "path" ? "path" : "string"),
})

const excludes = (list: string[] | undefined, here: string): boolean => Array.isArray(list) && !list.includes(here)

/** The order `dt status` folds by, least ready last; no evidence stands with unverified. */
const RANK: Record<string, number> = {
  ready: 0,
  configured: 1,
  unverified: 2,
  "no-evidence": 2,
  missing: 3,
  blocked: 4,
}
const rank = (state: string): number => RANK[state] ?? 4

/** The unit checks an item names: `checks` in a built record, `check` with the item's unit in a bare one. */
export const namedChecks = (item: Item): { unit: string; check: string }[] =>
  item.fields.checks ?? (item.fields.check !== undefined ? [{ unit: item.unit, check: item.fields.check }] : [])

/**
 * An item's computed fields on this machine (ESI D3, D5, D8, D18): an `os` or `arch` that excludes it reads
 * not needed here; a named unit check gives its status, detail and evidence, and one the unit does not
 * report reads no evidence (naming a unit that did not answer); several checks — one id declared by
 * several modules — read the least ready of them, with each unit's evidence; a probe's row gives its
 * own; with neither it reads declared. Only evidence ever reads ready. `unitChecks` is one unit's
 * inspect, or the inspect of whichever unit a check names.
 */
export function evaluate(
  item: Item,
  unitChecks: SetupCheck[] | ((unit: string) => SetupCheck[]),
  probes: Map<string, SetupCheck>,
  platform: Pick<Platform, "os" | "arch">
): Evaluation {
  const f = item.fields
  if (excludes(f.os, platform.os) || excludes(f.arch, platform.arch))
    return {
      state: "not-needed-here",
      detail: `needed on ${[...(f.os ?? []), ...(f.arch ?? [])].join(", ")}`,
      verified: null,
      next: "",
    }
  const checksOf = typeof unitChecks === "function" ? unitChecks : () => unitChecks
  const read = ({ unit, check }: { unit: string; check: string }): Evaluation => {
    const reported = checksOf(unit)
    const c = reported.find(x => x.id === check)
    if (c)
      return {
        state: CHECK_STATUSES.includes(c.status) ? c.status : "blocked",
        detail: c.detail ?? "",
        verified: c.evidence?.at ?? null,
        next: "",
      }
    return {
      state: "no-evidence",
      // a unit that did not answer within the bound is said so: its late answer is never read
      detail: reported.some(x => x.id === `${unit}.inspect` && x.detail === DID_NOT_ANSWER)
        ? `unit ${unit} ${DID_NOT_ANSWER}`
        : `unit ${unit} reports no check ${check}`,
      verified: null,
      next: "dt doctor",
    }
  }
  const named = namedChecks(item)
  const probe = probes.get(item.id)
  let ev: Evaluation
  if (named.length) {
    const evs = named.map(read)
    ev = evs.reduce((worst, e) => (rank(e.state) > rank(worst.state) ? e : worst))
    if (evs.length > 1) ev = { ...ev, detail: evs.map((e, k) => `${named[k].unit}: ${e.detail}`).join(" · ") }
  } else if (probe)
    ev = { state: probe.status, detail: probe.detail ?? "", verified: probe.evidence?.at ?? null, next: "" }
  else ev = { state: "declared", detail: "nothing checks this", verified: null, next: "" }
  if (["ready", "no-evidence", "declared"].includes(ev.state)) return ev
  // a secret is never given --input (ENV D8): a person types it at the muted prompt
  if (f.performer !== "unit" && f.env && ev.state === "missing" && isSecret(f.env, [{ from: item.id, ...declOf(f) }]))
    return { ...ev, next: `dt env set ${f.env}` }
  const input = f.performer !== "unit" && f.env && ev.state === "missing" ? ` --input ${f.env}=<value>` : ""
  return { ...ev, next: `dt setup ${item.unit} --item ${item.id}${input}` }
}

/**
 * The row an item adds to its unit's fold and doctor board. Not needed here reads ready (it holds
 * nothing back); no evidence and declared read unverified, so a unit never folds to ready on them.
 */
export const asCheck = (item: Item, ev: Evaluation): SetupCheck => ({
  id: item.id,
  status: ev.state === "not-needed-here" ? "ready" : CHECK_STATUSES.includes(ev.state) ? ev.state : "unverified",
  title: item.fields.name ?? item.id,
  detail:
    ev.state === "declared" || ev.state === "no-evidence" || ev.state === "not-needed-here"
      ? `${ev.state.replace(/-/g, " ")} — ${ev.detail}`
      : ev.detail,
  ...(ev.verified ? { evidence: { at: ev.verified } } : {}),
  ...(ev.next ? { fix: ev.next } : {}),
})

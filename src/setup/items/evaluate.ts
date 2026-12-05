import type { SetupCheck } from "../../types.ts"
import { CHECK_STATUSES, DID_NOT_ANSWER } from "../consts.ts"
import type { Evaluation, Item, Platform } from "./types.ts"

const excludes = (list: string[] | undefined, here: string): boolean => Array.isArray(list) && !list.includes(here)

/**
 * An item's computed fields on this machine (ESI D3, D5, D8): an `os` or `arch` that excludes it reads
 * not needed here; a named unit check gives its status, detail and evidence, and one the unit does not
 * report reads no evidence (naming a unit that did not answer); a probe's row gives its own; with
 * neither it reads declared. Only evidence ever reads ready.
 */
export function evaluate(
  item: Item,
  unitChecks: SetupCheck[],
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
  const c = f.check !== undefined ? unitChecks.find(x => x.id === f.check) : probes.get(item.id)
  const ev: Evaluation = !c
    ? f.check !== undefined
      ? {
          state: "no-evidence",
          // a unit that did not answer within the bound is said so: its late answer is never read
          detail: unitChecks.some(x => x.id === `${item.unit}.inspect` && x.detail === DID_NOT_ANSWER)
            ? `unit ${item.unit} ${DID_NOT_ANSWER}`
            : `unit ${item.unit} reports no check ${f.check}`,
          verified: null,
          next: "dt doctor",
        }
      : { state: "declared", detail: "nothing checks this", verified: null, next: "" }
    : {
        state: CHECK_STATUSES.includes(c.status) ? c.status : "blocked",
        detail: c.detail ?? "",
        verified: c.evidence?.at ?? null,
        next: "",
      }
  if (["ready", "no-evidence", "declared"].includes(ev.state)) return ev
  const input = f.performer !== "unit" && f.env && ev.state === "missing" ? ` --input ${f.env}=<value>` : ""
  return { ...ev, next: `dt setup ${item.unit} --item ${item.id.split("/").pop()}${input}` }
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

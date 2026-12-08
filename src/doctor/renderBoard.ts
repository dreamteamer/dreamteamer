import type { Capability } from "./types.ts"
import type { DoctorRow } from "../types.ts"

/** An env row's layer, as `dt env` words it: ` · source workspace (hides user)`; nothing for other rows. */
const sourceText = (k: DoctorRow): string =>
  k.source ? ` · source ${k.source}${k.hides?.length ? ` (hides ${k.hides.join(", ")})` : ""}` : ""

const GLYPH: Record<DoctorRow["state"], string> = { ok: "✔", warn: "⚠", bad: "✖" }

export function renderBoard(caps: Capability[]): string {
  return caps
    .flatMap(c => [
      `${c.name} — ${c.verdict}`,
      ...c.checks.map(
        k =>
          `  ${GLYPH[k.state]} ${k.label}${k.detail ? `  ${k.detail}` : ""}${sourceText(k)}${k.state !== "ok" && k.fix ? ` — fix: ${k.fix}` : ""}`
      ),
    ])
    .join("\n")
}

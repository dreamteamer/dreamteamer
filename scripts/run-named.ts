#!/usr/bin/env node
// The one runner a change request's `rnd/tests` records name: every test of a request is titled
// `<title>: <words>` (`cr-dt-011 line 1: …`), and
//
//   node scripts/run-named.ts 'cr-dt-011 line 1'
//
// runs exactly the tests whose title starts with `<title>:`. Anchored, colon included, so `line 1`
// never selects `line 10`. It exits non-zero when no test ran — a pattern that matches nothing passes
// vacuously under node's own runner — and when a test ran under any other title.
//
// Only the files whose source names the title are started (`--only`), so a title costs its own files
// and not the suite; the names of the tests that ran come back from the reporter (DT_TEST_NAMES).
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

/** node's `--test-name-pattern` for a title: escaped, anchored at the start, ending in its colon. */
export const titlePattern = (title: string): string => `^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:`

/** The test files whose source names `<title>:` — the only ones worth starting. */
export const filesNaming = (title: string, sources: Map<string, string>): string[] =>
  [...sources].filter(([, text]) => text.includes(`${title}:`)).map(([file]) => file)

/** Why a run does not prove the title, or null: no test ran, or one ran under another title. */
export function refusal(title: string, ran: string[]): string | null {
  if (!ran.length) return `no test titled "${title}: …" ran`
  const stray = ran.filter(name => !name.startsWith(`${title}:`))
  return stray.length ? `tests ran under another title: ${stray.join(" · ")}` : null
}

function main(title: string | undefined): number {
  if (!title) {
    console.error("✖ usage: node scripts/run-named.ts '<title>'   (every test titled '<title>: …')")
    return 2
  }
  const sources = new Map<string, string>()
  for (const tier of ["unit", "integration"])
    for (const name of readdirSync(join(ROOT, "test", tier)).filter(n => n.endsWith(".test.ts")))
      sources.set(join("test", tier, name), readFileSync(join(ROOT, "test", tier, name), "utf8"))
  const files = filesNaming(title, sources)
  if (!files.length) {
    console.error(`✖ no test file names "${title}:"`)
    return 1
  }
  const out = mkdtempSync(join(tmpdir(), "dt-run-named-"))
  const names = join(out, "names.json")
  try {
    const r = spawnSync(
      process.execPath,
      [join(ROOT, "scripts", "test.ts"), `--name=${titlePattern(title)}`, `--only=${files.join(",")}`],
      { cwd: ROOT, stdio: "inherit", env: { ...process.env, DT_TEST_NAMES: names } }
    )
    let ran: string[] = []
    try {
      ran = JSON.parse(readFileSync(names, "utf8"))
    } catch {
      /* the reporter wrote nothing: no test ran */
    }
    const why = refusal(title, ran)
    if (why) {
      console.error(`✖ ${why}`)
      return 1
    }
    console.log(`✔ ${ran.length} test(s) titled "${title}:" ran — exit ${r.status}`)
    return r.status ?? 1
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv[2]))

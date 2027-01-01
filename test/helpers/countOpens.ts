// Test-only preload (`node --import`): counts what a `dt` process does to the row files under one
// folder, and prints it at exit. Nothing in `src` knows it exists. DT_TEST_COUNT_DIR=<absolute folder>:
//   reads   every read of a `.csv` file under it (readFileSync, openSync, readFile), by file
//   walks   every directory listing at or under it (readdirSync, opendirSync, readdir) — a walk of the
//           folder is what building an id index takes, so a point read must make none
//   written every `.csv` file under it a write lands on (writeFileSync, or the rename that replaces it)
// plus the engine's own `rowStats()` — imported from the same `dist/` URL the bin loads, so it is the
// same module instance the command counted in — and the process's peak RSS. One line on stderr:
// `DT_COUNTS {json}`.
import fs from "node:fs"
import path from "node:path"
import { syncBuiltinESMExports } from "node:module"

const dir = process.env.DT_TEST_COUNT_DIR
if (dir) {
  const rowFile = await import(new URL("../../dist/store/lib/rowFile.js", import.meta.url).href)
  const reads: Record<string, number> = {}
  const walks: string[] = []
  const written = new Set<string>()
  const under = (p: unknown): string | null => {
    if (typeof p !== "string" && !(p instanceof URL)) return null
    const abs = path.resolve(p instanceof URL ? p.pathname : p)
    return abs === dir || abs.startsWith(dir + path.sep) ? path.relative(dir, abs) || "." : null
  }
  const read = (p: unknown): void => {
    const rel = under(p)
    if (rel?.endsWith(".csv")) reads[rel] = (reads[rel] ?? 0) + 1
  }
  const f = fs as unknown as Record<string, (...a: unknown[]) => unknown>
  const wrap = (name: string, before: (a: unknown[]) => void): void => {
    const orig = f[name]
    f[name] = function (this: unknown, ...a: unknown[]) {
      before(a)
      return orig.apply(this, a)
    }
  }
  wrap("readFileSync", a => read(a[0]))
  wrap("readFile", a => read(a[0]))
  wrap("openSync", a => (String(a[1] ?? "r").startsWith("r") ? read(a[0]) : undefined))
  for (const name of ["readdirSync", "opendirSync", "readdir"])
    wrap(name, a => {
      const rel = under(a[0])
      if (rel) walks.push(rel)
    })
  wrap("writeFileSync", a => {
    const rel = under(a[0])
    if (rel?.endsWith(".csv")) written.add(rel)
  })
  wrap("renameSync", a => {
    const rel = under(a[1])
    if (rel?.endsWith(".csv")) written.add(rel)
  })
  syncBuiltinESMExports()
  process.on("exit", () => {
    const rss = process.resourceUsage().maxRSS
    const counts = { reads, walks, written: [...written].sort(), rowStats: rowFile.rowStats(), maxRssKb: rss }
    fs.writeSync(2, `\nDT_COUNTS ${JSON.stringify(counts)}\n`)
  })
}

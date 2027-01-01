// Value withholding, `DT_WITHHOLD_VALUES=1`: for a run whose data nobody may read, `bin/dreamteamer.js`
// runs the command as a child with the switch cleared and prints only the STRUCTURE of what it printed.
// At the process boundary, so every channel is caught — `emit`, console, a child process, an uncaught
// error — and no verb is edited for it.
//
// What is printed, and the one rule it rests on. JSON: every scalar as its type name, every array as
// its length, and the top-level object by its keys only when every key is NAME-shaped — letters and `_`
// only, an engine key's leading `$` allowed (`$file`), no digit, hyphen, slash, dot or space — else as its
// key count; every object below the top (a map cell's keys are data) as its key count. There is no descriptor at this boundary,
// so a field name cannot be told from an id by lookup; an id is a path or a slug, and slugs join words
// with `-` and carry digits and dates. The loss, stated: an id that is one word of letters, used as a
// map key, would print. Text: `<verb>: <n> lines withheld`. A failure: `<verb>: refused`, then each
// row file and line (`<file>.csv:<line>`, a container, never a row id) and each `field <name>` the
// error text names; a file record's path IS its id, so it is never printed. The exit code is the child's.
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"

const NAME = /^\$?[A-Za-z_]+$/

/** A JSON value's structure: scalars as type names, arrays as lengths, an object as its keys or its key count. */
export function structure(v: unknown, top = true): unknown {
  if (Array.isArray(v)) return v.length
  if (v === null || typeof v !== "object") return v === null ? "null" : typeof v
  const keys = Object.keys(v)
  return top && keys.every(k => NAME.test(k))
    ? Object.fromEntries(keys.map(k => [k, structure((v as Record<string, unknown>)[k], false)]))
    : keys.length
}

function shown(out: string, verb: string): string {
  if (!out.trim()) return ""
  try {
    return `${JSON.stringify(structure(JSON.parse(out)), null, 2)}\n`
  } catch {
    return `${verb}: ${out.trimEnd().split("\n").length} lines withheld\n`
  }
}

/** Run `bin` with `args` as a child without the switch, print the structure of its output; its exit code. */
export function withheld(bin: string, args: string[]): number {
  const env = { ...process.env, DT_WITHHOLD_VALUES: "" }
  const stdio: ["inherit", "pipe", "pipe"] = ["inherit", "pipe", "pipe"]
  const r = spawnSync(process.execPath, [...process.execArgv, bin, ...args], {
    env,
    stdio,
    encoding: "utf8",
    maxBuffer: 2 ** 31,
  })
  const verb = args.find(a => !a.startsWith("-")) ?? "dt"
  const code = r.status ?? 1
  // the engine's own words come first on a line; from its first quote or parenthesis on, a value may be
  // (one holding a `"` unescaped); a row file is named only when it exists — a missing id ends `.csv:5` too
  const said = r.stderr.replace(/["(].*/g, "")
  const at = [...said.matchAll(/^(?:✖ )?([\w./-]+\.csv)(?::| line |: line )(\d+)/gm)]
    .filter(m => existsSync(m[1]))
    .map(m => `${m[1]}:${m[2]}`)
  const fields = [...said.matchAll(/\bfield ([A-Za-z_]+)(?=[\s:,]|$)/gm)].map(m => `field ${m[1]}`)
  process.stdout.write(shown(r.stdout, verb))
  process.stderr.write(
    code ? `${[`${verb}: refused`, ...new Set([...at, ...fields])].join("\n")}\n` : shown(r.stderr, verb)
  )
  return code
}

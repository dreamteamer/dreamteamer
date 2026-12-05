// cr-dt-012 Task 3: no engine source reads an env file but the layered reader and the writer. A file that
// names `.env` (either quote) or the user file's path is a reader unless it is one of the reader's or the
// writer's files, or one of the mentions the design lists as not value reads, each allowed by name.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src")

/** The layered reader and the writer's files: the only code that reads or rewrites an env file. */
const READER_AND_WRITER = [
  "workspace/layeredEnv.ts",
  "workspace/userEnvPath.ts",
  "setup/lib/envTarget.ts",
  "setup/lib/env-write.ts",
  "setup/lib/writeEnvAtomic.ts",
  "setup/lib/fingerprint.ts",
  "setup/lib/leftoverTemps.ts",
]

/** Mentions that read no value, by file and why (the design's list). */
const NOT_VALUE_READS: Record<string, string> = {
  "install/observeState.ts": "the worktree link: is .env a link, does the primary hold one",
  "install/applyInstall.ts": "the worktree link: placeLink to the primary's .env",
  "init/initCommand.ts": "the symlink filter: .env is exempt",
  "compile/compile.ts": "ENGINE_OWNED: a local asset may not be .env",
  "setup/runUnit.ts": "allowed until Task 5 moves its env action onto envTarget",
}

/** The code with its comments removed: prose naming `.env` reads nothing. */
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1")

/** A path to an env file — `".env"` (either quote), a template ending `/.env`, or the user file's path… */
const namesEnvFile = (text: string): boolean =>
  /["'`]\.env["'`]/.test(text) || /\/\.env["'`]/.test(text) || /\buserEnvPath\s*\(/.test(text)
/** …in a file that reads files: a mention in a label or a message, in a file that opens nothing, reads nothing. */
const reads = (text: string): boolean =>
  /\b(readFileSync|readFile|existsSync|statSync|lstatSync|openSync|createReadStream|realpathSync|readlinkSync)\s*\(/.test(
    text
  ) || /\b(gitExposure|fingerprint|leftoverTemps|placeLink|resolves|isLink)\s*\(/.test(text)
const mentions = (text: string): boolean => {
  const c = code(text)
  return namesEnvFile(c) && reads(c)
}

test("cr-dt-012 p-only-layered-reads-env: outside the layered reader and the writer, no source reads an env file", () => {
  const files = fs
    .readdirSync(SRC, { recursive: true })
    .map(String)
    .filter(f => f.endsWith(".ts"))
    .map(f => f.split(path.sep).join("/"))
  assert.ok(
    files.length > 100,
    `the scan found ${files.length} files — a scan that finds almost nothing proves nothing`
  )
  const hits = files.filter(f => mentions(fs.readFileSync(path.join(SRC, f), "utf8")))
  const readers = hits.filter(f => !READER_AND_WRITER.includes(f) && !(f in NOT_VALUE_READS))
  assert.deepEqual(readers, [], `these read an env file outside layeredEnv and the writer: ${readers.join(", ")}`)
  // every allowance still names a file that mentions .env — a stale allowance would hide a future reader
  for (const f of Object.keys(NOT_VALUE_READS))
    assert.ok(hits.includes(f), `${f} is allowed but no longer mentions .env`)
  assert.ok(hits.includes("workspace/layeredEnv.ts"), "the scan sees the reader itself")
})

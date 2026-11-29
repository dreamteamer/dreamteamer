import fs from "node:fs"
import path from "node:path"

const JUNK_DIRS = new Set(["__pycache__", "node_modules"])

const JUNK_FILE = /\.(pyc|pyo)$|^\.DS_Store$/

/**
 * THE collection walk — junk-excluding everywhere (store/check used to see .pyc files
 * compile deliberately skipped; one walk, one verdict).
 *
 * `seen`, when given, gets every directory the walk reads (an empty one included) with its mtime
 * taken BEFORE the read — what the store's id memo is keyed on, so a file landing in a directory
 * after it was read moves that directory past its recorded stamp.
 */
export function* walk(dir: string, seen?: Map<string, number>): Generator<string> {
  if (seen) seen.set(dir, fs.statSync(dir).mtimeMs)
  for (const name of fs.readdirSync(dir).sort()) {
    if (name.startsWith(".") || JUNK_DIRS.has(name)) continue
    if (JUNK_FILE.test(name)) continue
    const p = path.join(dir, name)
    if (fs.statSync(p).isDirectory()) yield* walk(p, seen)
    else yield p
  }
}

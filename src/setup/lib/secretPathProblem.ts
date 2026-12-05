import fs from "node:fs"

/**
 * A secret-path key's file: it must exist, be a file, and (posix) be readable by its owner only. The engine
 * never reads it, and the message names the KEY, never the path (cr-dt-012, ENV D8): the path of a secret
 * file is itself withheld from every output.
 */
export function secretPathProblem(key: string, value: string): string | null {
  let st
  try {
    st = fs.statSync(value)
  } catch {
    return `${key} names no file — dt env set ${key}`
  }
  if (!st.isFile()) return `${key} names a folder, not a file — dt env set ${key}`
  if (process.platform !== "win32" && st.mode & 0o077)
    return `${key} names a file others can read — chmod 600 the file it names`
  return null
}

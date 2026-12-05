import fs from "node:fs"

/**
 * A secret-path input's file: it must exist, be a file, and (posix) be readable by its owner only. The engine
 * never reads it. Given `key` — a setup item's key, under "no value is ever printed" — the problem names the
 * key and never the value, which may be a token pasted where a path belongs; a unit's own input keeps naming
 * the path, as it always has.
 */
export function secretPathProblem(value: string, key?: string): string | null {
  let st
  try {
    st = fs.statSync(value)
  } catch {
    return key ? `${key} names no file` : `${value}: no such file`
  }
  if (!st.isFile()) return key ? `${key} does not name a file` : `${value}: not a file`
  if (process.platform !== "win32" && st.mode & 0o077)
    return key
      ? `the file ${key} names is readable by other users — chmod 600 that file`
      : `${value} is readable by other users — chmod 600 ${value}`
  return null
}

/** `key` when a setup item of the unit declares it — the label that hides its value — else undefined. */
export const itemKey = (
  unit: { id: string; items?: { fields: { env?: string } }[] },
  key: string | undefined
): string | undefined => (key && unit.items?.some(x => x.fields.env === key) ? key : undefined)

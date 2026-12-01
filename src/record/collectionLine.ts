/**
 * A collection's ONE LINE in every agent file is its `description` and its `use_when`, and the two
 * are held to this many characters together. The line is an index entry: what a record is and when
 * to come to the collection. How to write a record belongs in the fields' descriptions, which are
 * read from the compiled descriptor before a first write of a kind.
 */
export const COLLECTION_LINE_CAP = 160

/**
 * What the cap counts: `description` plus `use_when`, each with runs of whitespace collapsed to one
 * space and trimmed. A character is one UTF-16 code unit (a string's `length`), so any tool can
 * repeat the count. The name and the words the listing adds are not counted.
 */
export function collectionLineLength(d: { description?: unknown; use_when?: unknown }): number {
  const flat = (s: unknown): number =>
    String(s ?? "")
      .replace(/\s+/g, " ")
      .trim().length
  return flat(d.description) + flat(d.use_when)
}

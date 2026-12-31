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

/**
 * The first word of a `use_when` when it is an ordinary capitalised one, else null. The listing prints
 * "Use when " before it, so it is written as the rest of a sentence. An acronym (`PR`), a name with a
 * capital inside it (`GitHub`) and `I` are spelled that way anywhere; a name like `Figma` cannot be told
 * from an ordinary word, which is why compile only warns.
 */
export function startsCapitalised(useWhen: unknown): string | null {
  const word = /^\s*([A-Za-z]+)/.exec(String(useWhen ?? ""))?.[1] ?? ""
  return /^(A|[A-Z][a-z]+)$/.test(word) ? word : null
}

/**
 * A module's ONE LINE — its `dreamteamer.description` (else its npm `description`), printed under its
 * title and above its collection lines, which already say what each record is. One clause: what the
 * module is for. Counted as `flatLength` counts.
 */
export const MODULE_LINE_CAP = 120

/**
 * A skill's `description` (plus `when_to_use`, which Claude Code appends to it) is its only trigger, and
 * every harness lists it at session start under a character budget (Claude Code: 1% of the context
 * window; past it, descriptions are dropped). Room for what the skill is for and the words a request
 * would contain; not for its history or its procedure.
 */
export const SKILL_DESCRIPTION_CAP = 250

/** Characters after collapsing whitespace runs and trimming — the one count every cap here uses. */
export function flatLength(...parts: unknown[]): number {
  return parts.reduce<number>(
    (n, s) =>
      n +
      String(s ?? "")
        .replace(/\s+/g, " ")
        .trim().length,
    0
  )
}

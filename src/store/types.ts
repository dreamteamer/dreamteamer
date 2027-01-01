export type Undo = () => void

/**
 * What a reference rewrite did: the files it wrote, the count, the occurrences it left (`skipped`: in
 * text it does not rewrite; `ambiguous`: a bare `[[base]]` more than one record answers), and its undo.
 */
export interface RewriteResult {
  touched: string[]
  rewrites: number
  /** `row`: the row of a row file whose free-text cell names the old record */
  skipped: { file: string; row?: string; count: number; oldRef: string; newRef: string }[]
  ambiguous: { file: string; count: number; base: string; claimants: string[]; oldRef: string; newRef: string }[]
  restore: Undo
  /** the rows of row files rewritten, `<collection>/<id>` */
  rows: string[]
}

/** What `relocatePlan` and `relocate` answer; `why` is `to-root` only for the internal `toRoot` reverse. */
export interface RelocatePlan<W = "placement" | "shape"> {
  collection: string
  moves: { id: string; from: string; to: string; why: W }[]
  problems: string[]
}

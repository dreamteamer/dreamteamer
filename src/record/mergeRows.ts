// Three-way merge of one row file AS TEXT: what git's merge driver for a row collection runs.
// Pure: no fs, no git, no descriptor.
import { MARKER_LINE } from "./rowsCsv.ts"

/** One conflict the merge wrote into the file: a row id (or "(the whole file)") and what clashed. */
export interface RowsConflict {
  id: string
  fields: string[]
}

interface Side {
  header: string[]
  rows: Map<string, string[]>
  broken: string | null
}

const MARK = { ours: "<<<<<<< ours", mid: "=======", theirs: ">>>>>>> theirs" }
const WHOLE = "(the whole file)"

/** The cells of one line as their SOURCE text, split on the commas outside quotes. A row is one line. */
function cellsOf(line: string): string[] {
  const out: string[] = []
  let cur = ""
  let quoted = false
  for (const ch of line) {
    if (ch === '"') quoted = !quoted
    if (ch === "," && !quoted) {
      out.push(cur)
      cur = ""
    } else cur += ch
  }
  out.push(cur)
  return out
}

/**
 * One side as header and rows. `broken` says why it cannot be merged by row: what the engine never
 * writes — no header (a zero-byte side: the engine keeps an emptied file as its header line), a
 * first column that is not `id`, a quoted id cell, one id twice, a column twice, a row of another
 * width than the header, a row with no id (each of these `dt` refuses to read). Merged by row, the first gave a
 * header of `id,` that nothing reads, and a quoted id was taken for another record.
 */
function read(text: string, mustHaveHeader: boolean): Side {
  const lines = text
    .split("\n")
    .map(l => l.replace(/\r$/, ""))
    .filter(l => l !== "")
  const rows = new Map<string, string[]>()
  if (!lines.length) return { header: [], rows, broken: mustHaveHeader ? "has no header line" : null }
  const [head, ...body] = lines.map(cellsOf)
  const wide = body.find(c => c.length !== head.length)
  let broken =
    head[0] !== "id"
      ? `holds a first column that is not id (${head[0]})`
      : new Set(head).size < head.length
        ? "names a column twice"
        : wide
          ? `holds a row of ${wide.length} cells, the header has ${head.length}`
          : body.some(c => !c[0].trim())
            ? "holds a row with no id"
            : null
  for (const c of body) {
    if (c[0].startsWith('"')) broken ??= `holds a quoted id cell (${c[0]})`
    if (rows.has(c[0])) broken ??= `holds the id ${c[0]} twice`
    rows.set(c[0], c.slice(1))
  }
  return { header: head.slice(1), rows, broken }
}

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * The merged header, or null when the two cannot be joined. Changed on one side: that side's. Changed
 * on both, each only adding columns to the base's (in any order): ours, then the columns theirs added
 * that ours lacks — a different field added on each branch is not a conflict, as it is not for one
 * file per record, and one name added on both is one column. Anything else (a column removed on one
 * side while the other changed the header too) is not guessed.
 */
function mergeHeader(b: string[], o: string[], t: string[]): string[] | null {
  if (sameList(o, t) || sameList(t, b)) return o
  if (sameList(o, b)) return t
  if (b.every(c => o.includes(c) && t.includes(c))) return [...o, ...t.filter(c => !o.includes(c))]
  return null
}

/**
 * Three-way merge of one file AS TEXT, by row id and then by cell. It reads no descriptor: the
 * canonical encoding makes two cells equal exactly when their values are, so the merge never reads a
 * schema older or newer than the branches it merges.
 *
 * COLUMNS ARE MATCHED BY NAME, NEVER BY POSITION. The header is merged first (`mergeHeader`), and each
 * side's rows are carried into it by column name: a column added is empty for the side without it, a
 * column moved keeps its cells, a column removed is dropped. A rename is not guessed: it is a column
 * removed and a column added. So a cell the other side WROTE in a column this side removed or renamed
 * — a new row with a value there, or an edit of that very cell, clearing it included — is a conflict
 * naming the field, and the marker line of the side that wrote it carries the value
 * (`— written in a column ours removed or renamed: memo=paid`), because its row, under the merged
 * header, has no cell to show it in. A value that was merely still there is not a conflict.
 *
 * A row both sides added under one id is a conflict unless the two are identical: nothing says they
 * are the same record. A row both sides edited merges cell by cell, and when a cell clashes the row is
 * written twice between markers, each version already carrying every cell that merged cleanly.
 *
 * When the headers cannot be joined, or a side cannot be read as rows (`read`), the whole file is the
 * conflict: both sides complete between markers, so nothing either side holds is lost.
 */
export function mergeRowsText(base: string, ours: string, theirs: string): { text: string; conflicts: RowsConflict[] } {
  const nl = (s: string): string => (s === "" || s.endsWith("\n") ? s : `${s}\n`)
  const whole = (why: string): { text: string; conflicts: RowsConflict[] } => ({
    text: `${MARK.ours}\n${nl(ours)}${MARK.mid}\n${nl(theirs)}${MARK.theirs}\n`,
    conflicts: [{ id: WHOLE, fields: [why] }],
  })
  if (MARKER_LINE.test(`${base}\n${ours}\n${theirs}`)) return whole("a side still holds conflict markers")
  const [b, o, t] = [read(base, false), read(ours, true), read(theirs, true)]
  const broken = o.broken ?? t.broken ?? b.broken
  if (broken) return whole(`a side ${broken}`)
  const H = mergeHeader(b.header, o.header, t.header)
  if (!H) return whole("the columns changed on both sides")
  const removed = b.header.filter(c => !H.includes(c))
  const cell = (side: Side, id: string, col: string): string | undefined => {
    const r = side.rows.get(id)
    const i = side.header.indexOf(col)
    return r === undefined ? undefined : i < 0 ? "" : (r[i] ?? "")
  }
  const row = (side: Side, id: string): string[] | undefined =>
    side.rows.has(id) ? H.map(col => cell(side, id, col) as string) : undefined
  /** What this side WROTE for this row in a removed column, as `col=value` or `col cleared`. */
  const wrote = (side: Side, id: string): { col: string; note: string }[] =>
    removed
      .filter(col => side.header.includes(col))
      .map(col => ({ col, v: cell(side, id, col), was: cell(b, id, col) ?? "" }))
      .filter(({ v, was }) => v !== undefined && v !== was)
      .map(({ col, v }) => ({ col, note: v === "" ? `${col} cleared` : `${col}=${v}` }))
  const out: [string, string[]][] = []
  const blocks: string[] = []
  const conflicts: RowsConflict[] = []
  const line = (id: string, c: string[] | undefined): string => (c ? `${[id, ...c].join(",")}\n` : "")
  const noted = (mark: string, other: string, w: { note: string }[]): string =>
    w.length ? `${mark} — written in a column ${other} removed or renamed: ${w.map(x => x.note).join(" · ")}` : mark
  for (const id of new Set([...o.rows.keys(), ...t.rows.keys()])) {
    const [rb, ro, rt] = [row(b, id), row(o, id), row(t, id)]
    const [wo, wt] = [wrote(o, id), wrote(t, id)]
    const stranded = [...wo, ...wt].map(w => `${w.col} (removed or renamed on the other side)`)
    const clash = (mine: string[] | undefined, yours: string[] | undefined, fields: string[]): void => {
      blocks.push(
        `${noted(MARK.ours, "theirs", wo)}\n${line(id, mine)}${MARK.mid}\n${line(id, yours)}${noted(MARK.theirs, "ours", wt)}\n`
      )
      conflicts.push({ id, fields })
    }
    if (ro && rt && !rb) {
      // added on both sides: one record only if they are the same row
      if (sameList(ro, rt) && !stranded.length) out.push([id, ro])
      else clash(ro, rt, ["(added on both sides)", ...stranded])
    } else if (ro && rt && rb) {
      const merged: string[] = []
      const at: number[] = []
      H.forEach((_, i) =>
        merged.push(ro[i] === rt[i] || rt[i] === rb[i] ? ro[i] : ro[i] === rb[i] ? rt[i] : (at.push(i), ro[i]))
      )
      if (!at.length && !stranded.length) out.push([id, merged])
      else
        clash(
          merged,
          merged.map((v, i) => (at.includes(i) ? rt[i] : v)),
          [...at.map(i => H[i]), ...stranded]
        )
    } else {
      const only = (ro ?? rt) as string[]
      if (!rb) {
        if (stranded.length) clash(ro, rt, stranded)
        else out.push([id, only])
      } else if (!sameList(only, rb) || stranded.length)
        clash(ro, rt, [ro ? "(removed by them, changed by us)" : "(removed by us, changed by them)", ...stranded])
    }
  }
  out.sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
  return { text: `id,${H.join(",")}\n${out.map(([id, c]) => line(id, c)).join("")}${blocks.join("")}`, conflicts }
}

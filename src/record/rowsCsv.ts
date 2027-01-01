// The text of a row file, `storage.format: csv`. Pure: no fs, no git, no store.
//
// A row file holds the records of one collection whose ids share a container: the row `bread` of
// `data/ledger/entries/2026-03.entry.csv` is the record `2026-03/bread`. The cell type is the
// DESCRIPTOR's, never sniffed from the text: `00123` in a string column stays a string, and a decimal
// amount kept as a string never passes through a float.
//
// The dialect, all of it:
//   - UTF-8, no BOM, LF row ends, one trailing LF. RFC 4180 quoting, `"` doubled.
//   - ONE ROW IS ONE LINE, always: in a string cell a line feed is written `\n`, a carriage return
//     `\r` and a backslash `\\`. A raw line break inside a cell is refused on read. That is what makes
//     a diff hunk, a blame line and a merge conflict each mean one row.
//   - header: `id`, then every stored field in descriptor order — all of them, absent or not.
//   - rows sorted by local id in code-unit order, so the bytes do not depend on insertion order.
//   - the id cell holds the LOCAL id and is never quoted; an id that would need it is refused.
//   - absent / null  → empty unquoted cell.   empty string → `""` (the one always-quoted scalar).
//   - string         → escaped as above; quoted only when it holds `,` or `"`, is empty, or has outer whitespace.
//   - integer/number → `String(n)`, the shortest text that reads back as the same double. ONLY that text
//     is read: every write rewrites the whole file, so a cell it would spell otherwise (`12.50`, a
//     17-digit number, `-0`) would change under a write to another row. Refused on read instead.
//   - boolean        → `true` / `false`.
//   - array / object → compact JSON, object keys sorted, always quoted. Only that text is read, as for a
//     number: the numbers inside one would change the same way.
import type { Descriptor, Fields } from "../types.ts"
import { jsonSchemaOf, storedFieldsOf } from "./descriptor.ts"
import { storageOf } from "./storageOf.ts"

export type CsvKind = "string" | "integer" | "number" | "boolean" | "json"
export interface CsvColumn {
  name: string
  kind: CsvKind
}
export interface CsvRow {
  /** the local id: the part of the record id after its container */
  id: string
  fields: Fields
  /** 1-based line of the row, set by decode. */
  line?: number
}

/**
 * A line a merge left in the file: git's markers, and diff3's base marker. An id may not begin with
 * one, so a line that does is never a row.
 */
export const MARKER_LINE = /^(<<<<<<<|\|\|\|\|\|\|\||=======|>>>>>>>)/m

const KINDS: Record<string, CsvKind> = { string: "string", integer: "integer", number: "number", boolean: "boolean" }

/** The columns of a collection's row file, `id` excluded: every stored field, in descriptor order. */
export function columnsOf(d: Descriptor): CsvColumn[] {
  const props = (jsonSchemaOf(d).properties ?? {}) as Record<string, { type?: unknown }>
  return Object.keys(storedFieldsOf(d)).map(name => ({ name, kind: KINDS[String(props[name]?.type)] ?? "json" }))
}

/** `v` with every object's keys in sorted order, so that its JSON does not depend on the order they were set in. */
export const sortKeys = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, sortKeys((v as Record<string, unknown>)[k])])
        )
      : v
/** Are `a` and `b` the same JSON, whatever order their keys were set in? */
export const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b))

const quote = (s: string): string => `"${s.replace(/"/g, '""')}"`
const ESC: Record<string, string> = { "\\": "\\\\", "\n": "\\n", "\r": "\\r" }
const UNESC: Record<string, string> = { "\\": "\\", n: "\n", r: "\r" }
const escape = (s: string): string => s.replace(/[\\\n\r]/g, c => ESC[c])
function unescape(s: string, where: string): string {
  return s.replace(/\\([\s\S]?)/g, (_, c: string) => {
    if (!(c in UNESC))
      throw new Error(`${where}: a backslash before ${JSON.stringify(c)} — only \\\\ \\n \\r are written`)
    return UNESC[c]
  })
}
const needsQuote = (s: string): boolean => s === "" || /[",]/.test(s) || /^\s|\s$/.test(s)
const cell = (s: string): string => (needsQuote(s) ? quote(s) : s)

function encodeCell(col: CsvColumn, v: unknown, where: string): string {
  if (v === undefined || v === null) return ""
  const bad = (): never => {
    throw new Error(`${where}: field ${col.name} is ${col.kind} but holds ${JSON.stringify(v)} — nothing was written.`)
  }
  switch (col.kind) {
    case "string":
      return typeof v === "string" ? cell(escape(v)) : bad()
    case "integer":
      return typeof v === "number" && Number.isSafeInteger(v) ? String(v) : bad()
    case "number":
      return typeof v === "number" && Number.isFinite(v) ? String(v) : bad()
    case "boolean":
      return typeof v === "boolean" ? String(v) : bad()
    default:
      return quote(JSON.stringify(sortKeys(v)))
  }
}

/** A row file's text. Throws on a field no column holds, a value its column cannot carry, or an id no row can start with. */
export function encodeRows(columns: CsvColumn[], rows: CsvRow[]): string {
  const known = new Set(columns.map(c => c.name))
  const seen = new Set<string>()
  const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const lines = [["id", ...columns.map(c => c.name)].map(cell).join(",")]
  for (const r of sorted) {
    if (seen.has(r.id)) throw new Error(`duplicate id ${r.id} in one file — nothing was written.`)
    seen.add(r.id)
    for (const k of Object.keys(r.fields))
      if (!known.has(k)) throw new Error(`${r.id}: unknown field ${k} — nothing was written.`)
    if (needsQuote(r.id) || /[\\\n\r]/.test(r.id) || MARKER_LINE.test(r.id))
      throw new Error(`id ${JSON.stringify(r.id)} cannot start a row unquoted — nothing was written.`)
    lines.push([r.id, ...columns.map(c => encodeCell(c, r.fields[c.name], r.id))].join(","))
  }
  return lines.join("\n") + "\n"
}

interface RawCell {
  text: string
  quoted: boolean
}

/** RFC 4180 reader that keeps WHETHER a cell was quoted: that is what tells `""` from absent. */
function parseCsv(text: string): { cells: RawCell[]; line: number }[] {
  const out: { cells: RawCell[]; line: number }[] = []
  const n = text.length
  const ends = (ch: string | undefined): boolean => ch === undefined || ch === "," || ch === "\n" || ch === "\r"
  let i = 0
  let line = 1
  while (i < n) {
    const row: RawCell[] = []
    for (;;) {
      let s = ""
      const quoted = text[i] === '"'
      if (quoted) {
        for (i++; ; i++) {
          if (i >= n) throw new Error(`line ${line}: unterminated quoted cell`)
          if (text[i] === "\n" || text[i] === "\r") throw new Error(`line ${line}: a line break inside a cell`)
          if (text[i] !== '"') s += text[i]
          else if (text[i + 1] === '"') s += text[++i]
          else break
        }
        if (!ends(text[++i])) throw new Error(`line ${line}: text after a closing quote`)
      } else
        for (; !ends(text[i]); i++) {
          if (text[i] === '"') throw new Error(`line ${line}: a quote inside an unquoted cell`)
          s += text[i]
        }
      row.push({ text: s, quoted })
      if (text[i] !== ",") break
      i++
    }
    out.push({ cells: row, line })
    if (text[i] === "\r") i++
    if (text[i] === "\n") i++
    line++
  }
  return out
}

/** How the engine writes a number, in words: a refused cell is for its author to correct, never rewritten. */
const NUMBER_RULE =
  " — write the cell as the engine writes numbers: no leading +, no leading zeros, no trailing zeros after the decimal point, no -0, no more digits than a double keeps (for more, declare the field `type: string`), an exponent only from 1e+21 up or below 0.000001"
const JSON_RULE =
  " — a list or map cell must be written the way the engine writes it: in quotes, no spaces between items, a map's keys sorted and each once, numbers as the engine writes numbers"

function decodeCell(col: CsvColumn, c: RawCell, where: string): unknown {
  if (c.text === "" && !c.quoted) return undefined
  const v = Number(c.text)
  const bad = (rule = ""): never => {
    throw new Error(`${where}: field ${col.name} is ${col.kind} but the cell reads ${JSON.stringify(c.text)}${rule}`)
  }
  switch (col.kind) {
    case "string":
      return unescape(c.text, where)
    case "integer":
      return Number.isSafeInteger(v) && String(v) === c.text ? v : bad(NUMBER_RULE)
    case "number":
      return Number.isFinite(v) && String(v) === c.text ? v : bad(NUMBER_RULE)
    case "boolean":
      return c.text === "true" ? true : c.text === "false" ? false : bad()
    default:
      try {
        const parsed: unknown = JSON.parse(c.text)
        if (encodeCell(col, parsed, where) === (c.quoted ? quote(c.text) : c.text)) return parsed
      } catch {
        /* not JSON: refused below, with the same words */
      }
      return bad(JSON_RULE)
  }
}

/**
 * A row file's rows, in file order. Columns are matched BY HEADER NAME, so a file written before a
 * field was added or reordered still reads; a header naming no field is an error, like any unknown field.
 */
export function decodeRows(text: string, columns: CsvColumn[]): CsvRow[] {
  const marker = MARKER_LINE.exec(text)
  // a merge leaves two kinds of block: one row twice, or the whole file twice — the same words fit both
  if (marker)
    throw new Error(
      `line ${text.slice(0, marker.index).split("\n").length}: an unresolved merge conflict — keep one side of each marked block and remove the marker lines`
    )
  const rows = parseCsv(text)
  if (!rows.length) return []
  const header = rows[0].cells.map(c => c.text)
  if (header[0] !== "id") throw new Error(`line 1: the first column is "${header[0]}", not "id"`)
  const byName = new Map(columns.map(c => [c.name, c]))
  const cols = header.slice(1).map((h, i) => {
    const c = byName.get(h)
    if (!c) throw new Error(`line 1: unknown field ${h}`)
    // a second column of one name would leave one of its cells unread
    if (header.indexOf(h, 1) !== i + 1) throw new Error(`line 1: the field ${h} twice`)
    return c
  })
  const seen = new Set<string>()
  const out: CsvRow[] = []
  for (const { cells, line } of rows.slice(1)) {
    if (cells.length !== header.length)
      throw new Error(`line ${line}: ${cells.length} cells, the header has ${header.length}`)
    const id = cells[0].text
    if (!id) throw new Error(`line ${line}: a row with no id`)
    if (seen.has(id)) throw new Error(`line ${line}: duplicate id ${id}`)
    seen.add(id)
    const fields: Fields = {}
    cols.forEach((c, i) => {
      const v = decodeCell(c, cells[i + 1], `line ${line} (${id})`)
      if (v !== undefined) fields[c.name] = v
    })
    out.push({ id, fields, line })
  }
  return out
}

/** Is this text exactly what `encodeRows` would write for its own rows? What `check` asks. */
export function isCanonical(text: string, columns: CsvColumn[]): boolean {
  return encodeRows(columns, decodeRows(text, columns)) === text
}

/**
 * Refuse a row collection where a function reads or writes one record per file (`parseRecord`,
 * `parseRecordText`, `serialize`, `idFromRecordPath`): it would read a row file as one record.
 */
export function refuseRows(d: Descriptor): void {
  if (storageOf(d).format === "csv")
    throw new Error(
      `${d.name} keeps its records as rows of CSV files (storage.format: csv), many to a file: read a row with readRow and write one with writeRow`
    )
}

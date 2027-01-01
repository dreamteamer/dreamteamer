// The text of a row file (`storage.format: csv`), cell by cell. Pure: no fs, no git.
import test from "node:test"
import assert from "node:assert/strict"
import { columnsOf, decodeRows, encodeRows, isCanonical, type CsvColumn } from "../../src/record/rowsCsv.ts"
import { desc } from "../helpers/partial.ts"

const COLS: CsvColumn[] = [
  { name: "date", kind: "string" },
  { name: "text", kind: "string" },
  { name: "amount", kind: "string" },
  { name: "qty", kind: "integer" },
  { name: "rate", kind: "number" },
  { name: "ok", kind: "boolean" },
  { name: "tags", kind: "json" },
  { name: "meta", kind: "json" },
]

const round = rows => decodeRows(encodeRows(COLS, rows), COLS).map(({ id, fields }) => ({ id, fields }))

test("the columns are the stored fields in descriptor order, typed by the JSON Schema", () => {
  const d = desc({
    compiled: {
      fields: {
        id: { type: "string", virtual: true },
        date: { type: "date" },
        qty: { type: "integer" },
        rate: { type: "number" },
        ok: { type: "boolean" },
        tags: { type: "string", many: true },
        last_modified: { type: "date-time", virtual: true },
      },
      json_schema: {
        type: "object",
        properties: {
          date: { type: "string" },
          qty: { type: "integer" },
          rate: { type: "number" },
          ok: { type: "boolean" },
          tags: { type: "array" },
        },
      },
    },
  })
  assert.deepEqual(columnsOf(d), [
    { name: "date", kind: "string" },
    { name: "qty", kind: "integer" },
    { name: "rate", kind: "number" },
    { name: "ok", kind: "boolean" },
    { name: "tags", kind: "json" },
  ])
})

test("every cell kind reads back as the value written", () => {
  const rows = [
    {
      id: "a",
      fields: {
        date: "2026-03-14",
        text: "plain",
        amount: "1234.50",
        qty: -3,
        rate: 0.1,
        ok: false,
        tags: ["x", "y,z"],
        meta: { b: 1, a: [null, "q"] },
      },
    },
  ]
  assert.deepEqual(round(rows), rows)
})

test("absent, null, empty string and empty array are three different cells", () => {
  const text = encodeRows(COLS, [
    { id: "absent", fields: {} },
    { id: "empty", fields: { text: "", tags: [] } },
    { id: "null", fields: { text: null } },
  ])
  assert.equal(text.split("\n")[1], "absent,,,,,,,,")
  assert.equal(text.split("\n")[2], 'empty,,"",,,,,"[]",')
  const back = Object.fromEntries(decodeRows(text, COLS).map(r => [r.id, r.fields]))
  assert.deepEqual(back.absent, {})
  assert.deepEqual(back.empty, { text: "", tags: [] })
  assert.deepEqual(back.null, {}, "null is written as absent — the one value the format folds")
})

test("the type is the column's, never sniffed from the text", () => {
  const rows = [{ id: "a", fields: { text: "000123", amount: "0.10", date: "2026-03-01" } }]
  const back = round(rows)[0].fields
  assert.equal(back.text, "000123")
  assert.equal(back.amount, "0.10", "a decimal kept as a string keeps its trailing zero")
  for (const s of ["true", "null", "1e5", "=SUM(A1)", "-5", " padded ", "2026-03"])
    assert.equal(round([{ id: "a", fields: { text: s } }])[0].fields.text, s)
})

test("commas, quotes, line breaks and non-Latin text survive", () => {
  for (const s of [
    "a,b",
    'say "hi"',
    "line1\nline2",
    "cr\r\nlf",
    "back\\slash \\n literal",
    "C:\\new\\rows",
    "領収書, 三月",
    "emoji 🧾",
    '","',
    '"',
  ])
    assert.equal(round([{ id: "a", fields: { text: s } }])[0].fields.text, s)
})

test("one row is one line, whatever the cell holds", () => {
  const text = encodeRows(COLS, [{ id: "a", fields: { text: "two\nlines\r\n", tags: ["x\ny"], meta: { k: "v\nw" } } }])
  assert.equal(text.split("\n").length, 3, "header, one row, the trailing empty piece")
  assert.throws(() => decodeRows('id,text\na,"raw\nbreak"\n', COLS), /line break inside a cell/)
  assert.throws(() => decodeRows("id,text\na,bad\\q\n", COLS), /backslash/)
})

test("an id that would need quoting, escaping, or reads as a merge marker cannot start a row", () => {
  for (const id of ["a,b", " a", "", 'q"', "a\\b", "a\nb", "<<<<<<< x", "=======", ">>>>>>>y", "|||||||"])
    assert.throws(() => encodeRows(COLS, [{ id, fields: {} }]), /cannot start a row unquoted/, JSON.stringify(id))
})

test("numbers: every double reads back bit for bit, and an unsafe integer is refused", () => {
  for (const n of [0.1 + 0.2, 1e21, 5e-324, -1234.5678, 3.4, 100, 1 / 3])
    assert.ok(Object.is(round([{ id: "a", fields: { rate: n } }])[0].fields.rate, n), String(n))
  assert.throws(() => encodeRows(COLS, [{ id: "a", fields: { qty: 2 ** 53 } }]), /integer/)
  assert.throws(() => encodeRows(COLS, [{ id: "a", fields: { qty: 1.5 } }]), /integer/)
})

test("the bytes do not depend on row order or object key order", () => {
  const a = { id: "b", fields: { meta: { z: 1, a: 2 } } }
  const b = { id: "a", fields: { meta: { a: 2, z: 1 } } }
  const one = encodeRows(COLS, [a, b])
  assert.equal(one, encodeRows(COLS, [b, a]))
  assert.ok(one.indexOf("\na,") < one.indexOf("\nb,"))
  assert.ok(one.includes('"{""a"":2,""z"":1}"'))
  assert.ok(isCanonical(one, COLS))
  assert.ok(one.endsWith("\n") && !one.includes("\r"))
})

test("a value its column cannot carry is refused at write, and a bad cell at read", () => {
  assert.throws(() => encodeRows(COLS, [{ id: "a", fields: { text: 5 } }]), /string/)
  assert.throws(() => encodeRows(COLS, [{ id: "a", fields: { nope: 1 } }]), /unknown field nope/)
  assert.throws(
    () =>
      encodeRows(COLS, [
        { id: "a", fields: {} },
        { id: "a", fields: {} },
      ]),
    /duplicate id/
  )
  const head = "id,date,text,amount,qty,rate,ok,tags,meta\n"
  assert.throws(() => decodeRows(head + "a,,,,abc,,,,\n", COLS), /line 2 \(a\): field qty is integer/)
  assert.throws(() => decodeRows(head + "a,,,,,,yes,,\n", COLS), /field ok is boolean/)
  assert.throws(() => decodeRows(head + "a,,,,,,,,\na,,,,,,,,\n", COLS), /line 3: duplicate id a/)
  assert.throws(() => decodeRows(head + "a,,,\n", COLS), /line 2: 4 cells/)
  assert.throws(() => decodeRows("id,date,typo\n", COLS), /unknown field typo/)
  assert.throws(() => decodeRows("date,id\n", COLS), /line 1: the first column is "date", not "id"/)
})

test("a header naming one field twice is refused, not read with one of its cells dropped", () => {
  assert.throws(() => decodeRows("id,text,text\na,one,two\n", COLS), /line 1: the field text twice/)
})

test("a file written with fewer or reordered columns still reads, and is reported non-canonical", () => {
  const old = "id,text,date\na,hello,2026-03-01\n"
  assert.deepEqual(decodeRows(old, COLS)[0].fields, { text: "hello", date: "2026-03-01" })
  assert.equal(isCanonical(old, COLS), false)
})

test("CRLF and a missing final newline read, and are not canonical; an empty file is no rows", () => {
  const crlf = "id,text\r\na,x\r\nb,y"
  assert.deepEqual(
    decodeRows(crlf, COLS).map(r => [r.id, r.fields.text, r.line]),
    [
      ["a", "x", 2],
      ["b", "y", 3],
    ]
  )
  assert.equal(isCanonical(crlf, COLS), false)
  assert.deepEqual(decodeRows("", COLS), [])
})

test("a file holding merge markers is refused with its line, and the message fits a row block and a whole-file block", () => {
  const head = "id,date,text\n"
  const rowBlock = `${head}b,2026-03-02,y\n<<<<<<< ours\na,2026-03-01,ours\n=======\na,2026-03-01,theirs\n>>>>>>> theirs\n`
  const wholeBlock = `<<<<<<< ours\n${head}a,2026-03-01,x\n=======\n${head}b,2026-03-02,y\n>>>>>>> theirs\n`
  const message = /an unresolved merge conflict — keep one side of each marked block and remove the marker lines/
  assert.throws(() => decodeRows(rowBlock, COLS), /^Error: line 3: /)
  assert.throws(() => decodeRows(rowBlock, COLS), message)
  assert.throws(() => decodeRows(wholeBlock, COLS), /^Error: line 1: /)
  assert.throws(() => decodeRows(wholeBlock, COLS), message)
  // diff3's base marker is a marker too
  assert.throws(() => decodeRows(`${head}||||||| base\n`, COLS), /line 2: an unresolved merge conflict/)
  // following the message reads, either way
  const keep = (text, drop) =>
    text
      .split("\n")
      .filter(l => !/^(<<<<<<<|=======|>>>>>>>)/.test(l) && !drop(l))
      .join("\n")
  assert.equal(
    decodeRows(
      keep(rowBlock, l => l.endsWith(",ours")),
      COLS
    ).length,
    2
  )
  const firstHalf = wholeBlock.slice(wholeBlock.indexOf("\n") + 1, wholeBlock.indexOf("=======\n"))
  assert.deepEqual(
    decodeRows(firstHalf, COLS).map(r => r.id),
    ["a"]
  )
})

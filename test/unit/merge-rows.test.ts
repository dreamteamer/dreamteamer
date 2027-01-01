// The three-way text merge of one row file — what git's merge driver for a row collection runs.
// Pure: generated rows, no fs, no git.
import test from "node:test"
import assert from "node:assert/strict"
import { mergeRowsText } from "../../src/record/mergeRows.ts"
import { decodeRows, encodeRows, isCanonical, type CsvColumn } from "../../src/record/rowsCsv.ts"

const COLS: CsvColumn[] = [
  { name: "date", kind: "string" },
  { name: "text", kind: "string" },
  { name: "amount", kind: "string" },
]
const T = (header, rows) => `id,${header.join(",")}\n${rows.map(r => r.join(",")).join("\n")}${rows.length ? "\n" : ""}`
/** A conflict block as the file holds it; a marker line may carry a note after its label. */
const block = (ours: string, theirs: string, note = "") =>
  `<<<<<<< ours\n${ours ? ours + "\n" : ""}=======\n${theirs ? theirs + "\n" : ""}>>>>>>> theirs${note}\n`

test("by id: adjacent adds, edits to neighbouring rows and to different fields of one row all merge", () => {
  const row = (id, f = {}) => ({ id, fields: { date: "2026-03-01", text: "t", amount: "1.00", ...f } })
  const base = encodeRows(COLS, [row("a"), row("b"), row("c")])
  const ours = encodeRows(COLS, [row("a", { text: "ours" }), row("b", { amount: "2.00" }), row("c"), row("z1")])
  const theirs = encodeRows(COLS, [row("a"), row("b", { text: "theirs" }), row("z2")])
  const m = mergeRowsText(base, ours, theirs)
  assert.deepEqual(m.conflicts, [])
  const got = Object.fromEntries(decodeRows(m.text, COLS).map(r => [r.id, r.fields]))
  assert.deepEqual(Object.keys(got), ["a", "b", "z1", "z2"], "c was removed by them and untouched by us")
  assert.equal(got.a.text, "ours")
  assert.deepEqual([got.b.text, got.b.amount], ["theirs", "2.00"])
  assert.ok(isCanonical(m.text, COLS), "the merge writes the file as the engine would")
})

test("by id: the same field of the same row, and a removal against an edit, are the conflicts; the same change on both sides is not", () => {
  const row = (id, f = {}) => ({ id, fields: { date: "2026-03-01", text: "t", ...f } })
  const base = encodeRows(COLS, [row("a"), row("b")])
  const m = mergeRowsText(
    base,
    encodeRows(COLS, [row("a", { text: "ours" }), row("b", { text: "kept and changed" })]),
    encodeRows(COLS, [row("a", { text: "theirs" })])
  )
  assert.deepEqual(m.conflicts, [
    { id: "a", fields: ["text"] },
    { id: "b", fields: ["(removed by them, changed by us)"] },
  ])
  const same = encodeRows(COLS, [row("a", { text: "both" }), row("b")])
  assert.deepEqual(mergeRowsText(base, same, same).conflicts, [])
})

test("a conflicting row is written as both versions between markers; the file refuses to parse until one side is kept", () => {
  const row = (id, f = {}) => ({ id, fields: { date: "2026-03-01", text: "t", ...f } })
  const base = encodeRows(COLS, [row("a"), row("b")])
  const m = mergeRowsText(
    base,
    encodeRows(COLS, [row("a", { text: "ours" }), row("b"), row("ours-added")]),
    encodeRows(COLS, [row("a", { text: "theirs" }), row("b"), row("theirs-added")])
  )
  assert.equal(m.conflicts.length, 1)
  assert.ok(m.text.includes(block("a,2026-03-01,ours,", "a,2026-03-01,theirs,")))
  assert.ok(
    m.text.includes("\nours-added,") && m.text.includes("\ntheirs-added,"),
    "what each side added is in the file"
  )
  assert.throws(() => decodeRows(m.text, COLS), /line \d+: an unresolved merge conflict/)
  const kept = m.text
    .split("\n")
    .filter(l => !/^(<<<<<<<|=======|>>>>>>>)/.test(l) && !l.startsWith("a,2026-03-01,ours"))
    .join("\n")
  assert.equal(decodeRows(kept, COLS).length, 4)
})

test("a field added on one branch and rows added on the other, either way round", () => {
  const base = T(["date", "text"], [["a", "2026-03-01", "x"]])
  const ours = T(["date", "note", "text"], [["a", "2026-03-01", "", "x"]]) // add-field, mid-header
  const theirs = T(
    ["date", "text"],
    [
      ["a", "2026-03-01", "x"],
      ["b", "2026-03-02", "y"],
    ]
  )
  for (const m of [mergeRowsText(base, ours, theirs), mergeRowsText(base, theirs, ours)]) {
    assert.deepEqual(m.conflicts, [])
    assert.equal(
      m.text,
      T(
        ["date", "note", "text"],
        [
          ["a", "2026-03-01", "", "x"],
          ["b", "2026-03-02", "", "y"],
        ]
      )
    )
  }
})

test("columns are matched by name — a reorder, and a remove with an add, keep every cell under its field", () => {
  const base = T(["date", "text", "amount"], [["a", "2026-03-01", "x", "1.00"]])
  const theirs = T(
    ["date", "text", "amount"],
    [
      ["a", "2026-03-01", "x", "1.00"],
      ["b", "2026-03-02", "y", "2.00"],
    ]
  )
  const reordered = mergeRowsText(base, T(["amount", "date", "text"], [["a", "1.00", "2026-03-01", "x"]]), theirs)
  assert.deepEqual(reordered.conflicts, [])
  assert.equal(
    reordered.text,
    T(
      ["amount", "date", "text"],
      [
        ["a", "1.00", "2026-03-01", "x"],
        ["b", "2.00", "2026-03-02", "y"],
      ]
    )
  )
  // `text` removed and `note` added on our side: same number of columns, different fields
  const swapped = mergeRowsText(
    T(["date", "text", "amount"], [["a", "2026-03-01", "", "1.00"]]),
    T(["date", "note", "amount"], [["a", "2026-03-01", "", "1.00"]]),
    T(
      ["date", "text", "amount"],
      [
        ["a", "2026-03-01", "", "1.00"],
        ["b", "2026-03-02", "", "2.00"],
      ]
    )
  )
  assert.deepEqual(swapped.conflicts, [])
  assert.equal(
    swapped.text,
    T(
      ["date", "note", "amount"],
      [
        ["a", "2026-03-01", "", "1.00"],
        ["b", "2026-03-02", "", "2.00"],
      ]
    )
  )
})

test("a field removed or renamed on one branch: a cell the other branch WROTE there is a conflict, one merely still there is not", () => {
  const base = T(
    ["date", "qty", "text"],
    [
      ["a", "2026-03-01", "1", "x"],
      ["c", "2026-03-03", "3", "z"],
    ]
  )
  const ours = T(
    ["date", "text"],
    [
      ["a", "2026-03-01", "x"],
      ["c", "2026-03-03", "z"],
    ]
  ) // rm-field qty
  // they edited ANOTHER field of a row that still held a qty: no conflict, the edit lands
  const quiet = mergeRowsText(
    base,
    ours,
    T(
      ["date", "qty", "text"],
      [
        ["a", "2026-03-01", "1", "edited"],
        ["c", "2026-03-03", "3", "z"],
        ["b", "2026-03-02", "", "new"],
      ]
    )
  )
  assert.deepEqual(quiet.conflicts, [])
  assert.equal(
    quiet.text,
    T(
      ["date", "text"],
      [
        ["a", "2026-03-01", "edited"],
        ["b", "2026-03-02", "new"],
        ["c", "2026-03-03", "z"],
      ]
    )
  )
  // they wrote the removed column: an edit of that very cell, and a new row with a value
  const loud = mergeRowsText(
    base,
    ours,
    T(
      ["date", "qty", "text"],
      [
        ["a", "2026-03-01", "9", "x"],
        ["c", "2026-03-03", "3", "z"],
        ["b", "2026-03-02", "7", "new"],
      ]
    )
  )
  assert.deepEqual(loud.conflicts, [
    { id: "a", fields: ["qty (removed or renamed on the other side)"] },
    { id: "b", fields: ["qty (removed or renamed on the other side)"] },
  ])
  // a rename is a remove and an add: rows the other side did not touch there merge, with the renamed cells kept
  const renamed = mergeRowsText(
    T(["date", "memo"], [["a", "2026-03-01", "x"]]),
    T(["date", "remark"], [["a", "2026-03-01", "x"]]),
    T(
      ["date", "memo"],
      [
        ["a", "2026-03-01", "x"],
        ["b", "2026-03-02", ""],
      ]
    )
  )
  assert.deepEqual(renamed.conflicts, [])
  assert.equal(
    renamed.text,
    T(
      ["date", "remark"],
      [
        ["a", "2026-03-01", "x"],
        ["b", "2026-03-02", ""],
      ]
    )
  )
})

// review finding a-stranded-write-is-not-in-the-conflict-block
test("a value written in a column the other branch removed or renamed is in the conflict block, beside the row, under its column's name", () => {
  const base = T(
    ["a", "b"],
    [
      ["r1", "x1", "y1"],
      ["r2", "x2", "y2"],
    ]
  )
  const renamed = T(
    ["a", "c"],
    [
      ["r1", "x1", "y1"],
      ["r2", "x2", "y2"],
    ]
  ) // rename-field b c
  const wrote = T(
    ["a", "b"],
    [
      ["r1", "x1", "Y1"],
      ["r2", "x2", "y2"],
      ["r3", "x3", "y3"],
    ]
  ) // an edit of b, and a new row with a b
  const m = mergeRowsText(base, renamed, wrote)
  assert.deepEqual(m.conflicts, [
    { id: "r1", fields: ["b (removed or renamed on the other side)"] },
    { id: "r3", fields: ["b (removed or renamed on the other side)"] },
  ])
  const note = " — written in a column ours removed or renamed: b=Y1"
  assert.ok(m.text.includes(block("r1,x1,y1", "r1,x1,y1", note)), m.text)
  assert.ok(m.text.includes(block("", "r3,x3,", " — written in a column ours removed or renamed: b=y3")), m.text)
  // either way round: the note is on the marker of the side that wrote
  const back = mergeRowsText(base, wrote, renamed)
  assert.ok(
    back.text.includes(
      `<<<<<<< ours — written in a column theirs removed or renamed: b=Y1\nr1,x1,y1\n=======\nr1,x1,y1\n>>>>>>> theirs\n`
    ),
    back.text
  )
  // what the reader's message says — keep one side of each block, drop the marker lines — reads
  const resolved = m.text
    .split("\n")
    .filter(l => !/^(<<<<<<<|=======|>>>>>>>)/.test(l))
    .filter((l, i, all) => all.indexOf(l) === i)
    .join("\n")
  assert.deepEqual(
    decodeRows(resolved, [
      { name: "a", kind: "string" },
      { name: "c", kind: "string" },
    ])
      .map(r => r.id)
      .sort(),
    ["r1", "r2", "r3"]
  )
})

// review finding clearing-a-cell-in-a-renamed-column-merges-silently
test("a cell cleared in a column the other branch removed or renamed is a conflict, never the old value back", () => {
  const base = T(
    ["a", "b"],
    [
      ["r1", "x1", "y1"],
      ["r2", "x2", "y2"],
    ]
  )
  const renamed = T(
    ["a", "c"],
    [
      ["r1", "x1", "y1"],
      ["r2", "x2", "y2"],
    ]
  )
  const removed = T(
    ["a"],
    [
      ["r1", "x1"],
      ["r2", "x2"],
    ]
  )
  const cleared = T(
    ["a", "b"],
    [
      ["r1", "x1", ""],
      ["r2", "x2", "y2"],
    ]
  )
  const clearedAndEdited = T(
    ["a", "b"],
    [
      ["r1", "X1", ""],
      ["r2", "x2", "y2"],
    ]
  )
  for (const [label, other] of [
    ["renamed", renamed],
    ["removed", removed],
  ] as const) {
    for (const [ours, theirs] of [
      [other, cleared],
      [cleared, other],
      [other, clearedAndEdited],
    ]) {
      const m = mergeRowsText(base, ours, theirs)
      assert.deepEqual(m.conflicts, [{ id: "r1", fields: ["b (removed or renamed on the other side)"] }], label)
      assert.match(m.text, /written in a column (ours|theirs) removed or renamed: b cleared/, label)
      assert.doesNotMatch(m.text.split("<<<<<<<")[0], /^r1,/m, `${label}: r1 is not merged silently`)
    }
  }
})

// review finding a-field-added-on-each-branch-conflicts-every-file-whole
test("a different field added on each branch merges to both headers, ours' order then theirs' additions, with no conflict", () => {
  const base = T(
    ["a", "b"],
    [
      ["r1", "x1", "y1"],
      ["r2", "x2", "y2"],
    ]
  )
  const ours = T(
    ["a", "c", "b"],
    [
      ["r1", "x1", "z1", "y1"],
      ["r2", "x2", "", "y2"],
    ]
  )
  const theirs = T(
    ["a", "b", "d"],
    [
      ["r1", "x1", "y1", ""],
      ["r2", "X2", "y2", "w2"],
      ["r3", "x3", "y3", "w3"],
    ]
  )
  const m = mergeRowsText(base, ours, theirs)
  assert.deepEqual(m.conflicts, [])
  assert.equal(
    m.text,
    T(
      ["a", "c", "b", "d"],
      [
        ["r1", "x1", "z1", "y1", ""],
        ["r2", "X2", "", "y2", "w2"],
        ["r3", "x3", "", "y3", "w3"],
      ]
    )
  )
  // the same field added on both branches, at different places, is one column in ours' place
  const both = mergeRowsText(
    base,
    T(
      ["e", "a", "b"],
      [
        ["r1", "e1", "x1", "y1"],
        ["r2", "", "x2", "y2"],
      ]
    ),
    T(
      ["a", "b", "e"],
      [
        ["r1", "x1", "y1", ""],
        ["r2", "x2", "y2", "e2"],
      ]
    )
  )
  assert.deepEqual(both.conflicts, [])
  assert.equal(
    both.text,
    T(
      ["e", "a", "b"],
      [
        ["r1", "e1", "x1", "y1"],
        ["r2", "e2", "x2", "y2"],
      ]
    )
  )
  // a file new on both branches with different columns: the union too
  const fresh = mergeRowsText("", T(["a", "c"], [["n1", "x", "z"]]), T(["a", "d"], [["n2", "x", "w"]]))
  assert.deepEqual(fresh.conflicts, [])
  assert.equal(
    fresh.text,
    T(
      ["a", "c", "d"],
      [
        ["n1", "x", "z", ""],
        ["n2", "x", "", "w"],
      ]
    )
  )
})

test("columns that cannot be joined — one branch removes, the other adds, or each removes another — are a whole-file conflict with both sides complete", () => {
  const base = T(["date", "text", "amount"], [["a", "2026-03-01", "x", "1"]])
  const ours = T(
    ["date", "text"],
    [
      ["a", "2026-03-01", "x"],
      ["mine", "2026-03-05", "m"],
    ]
  )
  for (const theirs of [
    T(
      ["date", "text", "amount", "two"],
      [
        ["a", "2026-03-01", "x", "1", ""],
        ["yours", "2026-03-06", "y", "2", ""],
      ]
    ),
    T(
      ["date", "amount"],
      [
        ["a", "2026-03-01", "1"],
        ["yours", "2026-03-06", "2"],
      ]
    ),
  ]) {
    const m = mergeRowsText(base, ours, theirs)
    assert.deepEqual(m.conflicts, [{ id: "(the whole file)", fields: ["the columns changed on both sides"] }])
    assert.equal(m.text, `<<<<<<< ours\n${ours}=======\n${theirs}>>>>>>> theirs\n`, "both sides complete")
    assert.throws(() => decodeRows(m.text, COLS), /keep one side of each marked block/)
  }
})

test("a side that is not rows — one id twice — is a whole-file conflict", () => {
  const base = T(["date", "text"], [["a", "2026-03-01", "x"]])
  const twice = T(
    ["date", "text"],
    [
      ["a", "2026-03-01", "x"],
      ["a", "2026-03-02", "y"],
    ]
  )
  assert.deepEqual(mergeRowsText(base, twice, base).conflicts, [
    { id: "(the whole file)", fields: ["a side holds the id a twice"] },
  ])
})

// review finding inputs-dt-never-writes-give-the-driver-a-header-nothing-reads
test("a zero-byte side, or a side whose id cell is quoted, is a whole-file conflict, never a header nothing reads", () => {
  const base = T(
    ["a", "b"],
    [
      ["r1", "x1", "y1"],
      ["r2", "x2", "y2"],
    ]
  )
  for (const [ours, theirs] of [
    ["", base],
    [base, ""],
  ]) {
    const m = mergeRowsText(base, ours, theirs)
    assert.deepEqual(m.conflicts, [{ id: "(the whole file)", fields: ["a side has no header line"] }])
    assert.equal(m.text, `<<<<<<< ours\n${ours}=======\n${theirs}>>>>>>> theirs\n`)
  }
  const quoted = T(
    ["a", "b"],
    [
      ['"r1"', "x1", "y1"],
      ["r2", "x2", "y2"],
    ]
  )
  const edited = T(
    ["a", "b"],
    [
      ["r1", "X1", "y1"],
      ["r2", "x2", "y2"],
    ]
  )
  for (const [ours, theirs] of [
    [quoted, edited],
    [edited, quoted],
  ])
    assert.deepEqual(mergeRowsText(base, ours, theirs).conflicts, [
      { id: "(the whole file)", fields: ['a side holds a quoted id cell ("r1")'] },
    ])
  // an empty base is a file added on both branches, and merges
  assert.deepEqual(mergeRowsText("", base, base), { text: base, conflicts: [] })
})

test("one id added on both branches is one record only when the two rows are identical", () => {
  const base = T(["date", "text"], [["a", "2026-03-01", "x"]])
  const add = (text, date = "2026-03-09") =>
    T(
      ["date", "text"],
      [
        ["a", "2026-03-01", "x"],
        ["n", date, text],
      ]
    )
  assert.deepEqual(mergeRowsText(base, add("same"), add("same")).conflicts, [])
  const m = mergeRowsText(base, add("ours", "2026-03-09"), add("theirs", "2026-03-20"))
  assert.deepEqual(m.conflicts, [{ id: "n", fields: ["(added on both sides)"] }])
  assert.ok(m.text.includes(block("n,2026-03-09,ours", "n,2026-03-20,theirs")))
  // an empty base and the same id on both sides, too
  assert.equal(
    mergeRowsText("", T(["date"], [["n", "2026-03-01"]]), T(["date"], [["n", "2026-03-02"]])).conflicts.length,
    1
  )
})

test("each side of a conflicting row already holds every cell that merged cleanly; CRLF input is read", () => {
  const base = T(["date", "text", "amount"], [["a", "2026-03-01", "t", "1.00"]])
  const ours = T(["date", "text", "amount"], [["a", "2026-03-01", "ours", "2.00"]])
  const theirs = T(["date", "text", "amount"], [["a", "2026-04-09", "theirs", "1.00"]]).replace(/\n/g, "\r\n")
  const m = mergeRowsText(base, ours, theirs)
  assert.deepEqual(m.conflicts, [{ id: "a", fields: ["text"] }])
  assert.ok(m.text.includes(block("a,2026-04-09,ours,2.00", "a,2026-04-09,theirs,2.00")))
})

// review finding the-merge-driver-merges-a-malformed-side-clean-and-drops-what-it-held
test("a side dt would refuse to read — a cell past the header, a column named twice, a row with no id — is a whole-file conflict", () => {
  const base = "id,name,note\na,A,one\nb,B,two\n"
  for (const [theirs, why] of [
    ["id,name,note\na,A,one,EXTRA\nb,B,two\n", "a side holds a row of 4 cells, the header has 3"],
    ["id,name,note,note\na,A,one,X\nb,B,two,Y\n", "a side names a column twice"],
    [`${base}   \n`, "a side holds a row of 1 cells, the header has 3"],
    [`${base},C,three\n`, "a side holds a row with no id"],
  ])
    assert.deepEqual(mergeRowsText(base, base, theirs).conflicts, [{ id: "(the whole file)", fields: [why] }])
})

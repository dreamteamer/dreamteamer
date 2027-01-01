// Tier 2 — compile and a row collection (`storage.format: csv`): what it accepts, and the six shapes it
// refuses, each with the reason in the message. Generated names only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { workspace, writeCollection, compileError, readFile } from "../helpers/ws.ts"
import { load } from "../../src/lib/yaml.ts"

/** A monthly row collection: the id's container is the month, so each month is one file. */
const ENTRIES = {
  description: "One generated ledger entry.",
  storage: { format: "csv" },
  ids: { from: "{{ date | date:YYYY-MM }}/{{ name | slug }}" },
  fields: {
    name: { type: "string", required: true },
    date: { type: "date", required: true },
    amount: { type: "string", pattern: "^-?\\d+\\.\\d{2}$" },
  },
}
/** A folder collection a placed collection could live in. */
const ACCOUNTS = {
  description: "One generated account.",
  storage: { shape: "folder", entry: "account.md" },
  ids: { from: "{{ name | slug }}" },
  fields: { name: { type: "string", required: true }, notes: { type: "markdown", body: true } },
}

const compileWith = (collections: Record<string, Record<string, any>>): { root: string; err: string | null } => {
  const w = workspace({ compile: false })
  for (const [name, d] of Object.entries(collections)) writeCollection(w.root, name, d)
  return { root: w.root, err: compileError(w.ws) }
}
const refused = (collections: Record<string, Record<string, any>>, ...res: RegExp[]): void => {
  const { err } = compileWith(collections)
  assert.ok(err, "expected a compile error")
  for (const re of res) assert.match(err, re)
}
const ROWS = /collection "entries" is `format: csv`/

describe("compile accepts a row collection", () => {
  test("`storage.format: csv` compiles, and the runtime descriptor says csv", () => {
    const { root, err } = compileWith({ entries: ENTRIES })
    assert.equal(err, null)
    const d = load<any>(readFile(root, ".dreamteamer/collections/entries.collection.yaml"))
    assert.equal(d.storage.format, "csv")
  })
})

describe("compile refuses what a row cannot be, with the reason", () => {
  test("shape: folder — a row has no folder", () => {
    refused(
      { entries: { ...ENTRIES, storage: { format: "csv", shape: "folder", entry: "entry.md" } } },
      ROWS,
      /a row has no folder of its own; drop `shape: folder`/
    )
  })

  test("storage.under — a row is not placed inside a parent's folder", () => {
    refused(
      {
        accounts: ACCOUNTS,
        entries: {
          ...ENTRIES,
          storage: { format: "csv", under: { parent: "account", subfolder: "entries" } },
          fields: { ...ENTRIES.fields, account: { type: "accounts", required: true } },
        },
      },
      ROWS,
      /a row is not placed inside a parent's folder; drop `storage.under`/
    )
  })

  test("the parent of a placed collection — a row has no folder to hold another collection's records", () => {
    refused(
      {
        entries: ENTRIES,
        notes: {
          description: "One generated note placed under its entry.",
          storage: { under: { parent: "entry", subfolder: "notes" } },
          ids: { from: "{{ name | slug }}" },
          fields: {
            name: { type: "string", required: true },
            entry: { type: "entries", required: true },
            body: { type: "markdown", body: true },
          },
        },
      },
      /collection "notes": storage.under: "entries" is `format: csv`/,
      /a row has no folder to hold another collection's records/
    )
  })

  test("a body field — prose stays one file per record", () => {
    refused(
      { entries: { ...ENTRIES, fields: { ...ENTRIES.fields, memo: { type: "markdown", body: true } } } },
      ROWS,
      /field "memo" is a body/,
      /drop `body`, or keep the collection `format: md`/
    )
  })

  test("storage.accept — it checks a binary record's file, and a row is not a file", () => {
    refused(
      { entries: { ...ENTRIES, storage: { format: "csv", accept: ["png"] } } },
      ROWS,
      /`storage.accept` checks a binary record's file, and a row is not a file; drop it/
    )
  })

  test("storage.max_bytes — it checks a binary record's file, and a row is not a file", () => {
    refused(
      { entries: { ...ENTRIES, storage: { format: "csv", max_bytes: 1000 } } },
      ROWS,
      /`storage.max_bytes` checks a binary record's file, and a row is not a file; drop it/
    )
  })
})

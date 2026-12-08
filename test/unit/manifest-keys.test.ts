// cr-dt-012 Task 4: one normaliser for every manifest entry — a bare name or an object entry
// `{ name, description, example, scope, secret, input }` reads the same to every engine reader.
import test from "node:test"
import assert from "node:assert/strict"
import { manifestKeys, manifestNames } from "../../src/setup/lib/manifestKeys.ts"

test("cr-dt-012 p-object-entry-key-through-setup: manifestKeys normalises a bare name and an object entry alike", () => {
  assert.deepEqual(
    manifestKeys([
      "PLAIN",
      { name: "OBJ", description: "d", example: "e", scope: "workspace", secret: true, input: "rows" },
      { name: "BARE_OBJ" },
    ]),
    [
      { name: "PLAIN", scope: "user" },
      { name: "OBJ", description: "d", example: "e", scope: "workspace", secret: true, input: "rows" },
      { name: "BARE_OBJ", scope: "user" },
    ]
  )
  assert.deepEqual(manifestNames(["A", { name: "B" }, null, 3, { nope: 1 }]), ["A", "B"])
  assert.deepEqual(manifestKeys(undefined), [])
})

// Tier 2 — where a session is sent before its first write of a kind, and the compile warning for a
// `use_when` that starts with a capital.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { workspace, simpleCollection, readFile } from "../helpers/ws.ts"

describe("the agent files send a session to dt get, not to the yaml", () => {
  test("the opening paragraph, the listing and the no-records line name the command; none names the folder", () => {
    const w = workspace({ collections: { notes: simpleCollection({ description: "A note." }) } })
    for (const f of ["CLAUDE.md", "AGENTS.md", "GEMINI.md"]) {
      const t = readFile(w.root, f)!
      assert.match(t, /schemas \(read\): `dt get collections\/<name>`/, f)
      assert.match(t, /Run\n`dt get collections\/<name>` before writing a kind for the first time this session/, f)
      assert.doesNotMatch(t, /\.dreamteamer\/collections/, f)
    }
  })
  test("the skill and the schema of `collections` say where the file keeps its fields", () => {
    const w = workspace()
    const skill = ".dreamteamer/skills/using-dreamteamer"
    assert.match(readFile(w.root, `${skill}/SKILL.md`)!, /schemas \(read\) \| `dt get collections\/<name>`/)
    assert.match(readFile(w.root, `${skill}/references/records.md`)!, /run `dt get collections\/<collection>`/)
    assert.match(readFile(w.root, `${skill}/references/agents.md`)!, /run `dt get collections\/<name>` for every/)
    assert.match(readFile(w.root, `${skill}/references/collections.md`)!, /authored keys without\s+`fields`/)
    assert.match(w.dt("get", "collections/collections").stdout, /as\s+`compiled\.fields`/)
  })
})

describe("a use_when that starts with a capital", () => {
  const on = (use_when: string) =>
    workspace({ collections: { notes: simpleCollection({ description: "A note.", use_when }) } })
  const about = (lines: string[]) => lines.filter(l => l.includes("starts with a capital"))

  test("is warned about once, by name, and compile still succeeds", () => {
    for (const [line, word] of [
      ["Writing code or reviewing it.", "Writing"],
      ["Writing, measuring or pinning.", "Writing"],
      ["A change is proposed.", "A"],
    ]) {
      const w = on(line)
      const hits = about(w.out!.warnings)
      assert.equal(hits.length, 1, line)
      assert.ok(hits[0].includes("collection notes") && hits[0].includes(`("${word} …")`), hits[0])
      assert.equal(w.out!.code, 0)
      const c = w.dt("check")
      assert.equal(c.code, 0, c.stderr)
      assert.deepEqual(about((c.stdout + c.stderr).split("\n")), [])
    }
  })
  test("is not one when the word is spelled that way anywhere", () => {
    for (const line of ["writing code.", "PR review lands.", "GitHub sends a hook.", "I am asked."])
      assert.deepEqual(about(on(line).out!.warnings), [], line)
  })
})

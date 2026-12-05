// Tier 2 — the LISTING every agent file carries: one line per collection, nothing a harness or one
// command already supplies, and the skills list only where a harness does not list skills itself.
// "As an agent, the listing tells me what a record is and when to come to a collection; how to write
// one I read from its descriptor." Invented names only.
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workspace, twoModuleWorkspace, simpleCollection, compileQuietly, readFile } from "../helpers/ws.ts"

const FILES = ["CLAUDE.md", "AGENTS.md", "GEMINI.md", ".cursor/rules/dreamteamer.mdc"]
const coll = (extra: Record<string, unknown>) => simpleCollection({ storage: { suffix: "thing" }, ...extra })

describe("a collection is one line", () => {
  const ws = workspace({
    collections: {
      gadgets: coll({ description: "A gadget on the shelf.", use_when: "a gadget is counted or sold." }),
      widgets: coll({ description: "a widget, no period" }),
      levers: coll({ description: "A lever!", use_when: "something has to be `pulled`, with $& in it." }),
      "odd-ones": coll({ use_when: "nothing else fits." }),
      bare: coll({}),
    },
  })

  test("name, description, then `Use when` and the use_when — in all four files", () => {
    for (const f of FILES) {
      const text = readFile(ws.root, f)
      assert.match(text, /^- gadgets — A gadget on the shelf\. Use when a gadget is counted or sold\.$/m, f)
      assert.match(text, /^- widgets — a widget, no period\.$/m, `${f}: a period is added, and nothing else`)
      assert.match(text, /^- levers — A lever! Use when something has to be `pulled`, with \$& in it\.$/m, f)
      assert.match(text, /^- odd-ones\. Use when nothing else fits\.$/m, `${f}: use_when alone`)
      assert.match(text, /^- bare$/m, `${f}: neither key is a bare name`)
    }
  })

  test("there is no second line per collection: no `use when:` and no `write:` line anywhere", () => {
    for (const f of FILES) assert.doesNotMatch(readFile(ws.root, f), /^ {4}(use when|write):/m, f)
  })
})

describe("what the harness or one command already supplies is not listed", () => {
  const build = () => {
    const ws = twoModuleWorkspace({ compile: false })
    const skillDir = path.join(ws.root, "modules/hr/skills/hiring")
    fs.mkdirSync(skillDir, { recursive: true })
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      "---\nname: hiring\ndescription: Use when a role is opened and SKILL-TRIGGER-TEXT applies.\n---\nDo it.\n"
    )
    fs.mkdirSync(path.join(ws.root, "modules/hr/commands"), { recursive: true })
    fs.writeFileSync(
      path.join(ws.root, "modules/hr/commands/open-role.command.md"),
      "---\nname: open-role\ndescription: Open a role.\n---\nOpen it.\n"
    )
    fs.mkdirSync(path.join(ws.root, "modules/hr/command-bindings"), { recursive: true })
    fs.writeFileSync(
      path.join(ws.root, "modules/hr/command-bindings/open-role--positions.command-binding.yaml"),
      "command: commands/open-role\ncollection: collections/hr/positions\nscope: record\ndescription: open it\navailable_when:\n  name:\n    _nempty: true\n"
    )
    assert.equal(compileQuietly(ws.ws).code, 0)
    return ws
  }

  test("no skills, commands, runs or verbs line rides under a module heading", () => {
    const ws = build()
    for (const f of FILES) {
      const text = readFile(ws.root, f)
      assert.match(text, /^\*\*Hr\*\* [^\n]*\n- hr\/positions — /m, `${f}: its collections follow its heading`)
      assert.doesNotMatch(text, /^ {2}(skills|commands|runs|verbs): /m, f)
    }
  })

  test("the bound verbs are ONE line naming `dt next` and the bound collections, with no gate", () => {
    const ws = build()
    for (const f of FILES) {
      const text = readFile(ws.root, f)
      assert.match(
        text,
        /^VERBS — `dt next <collection>\[\/<id>\]` names the commands bound to a record and the state that makes each available\. Collections with bound commands: env-setup-items · hr\/positions\.$/m,
        f
      )
      assert.doesNotMatch(text, /available when|VERBS BOUND TO COLLECTIONS|name set/, f)
    }
  })

  test("Codex, Pi and Gemini CLI list skills themselves: AGENTS.md and GEMINI.md carry no skills list; the Cursor rule does", () => {
    const ws = build()
    assert.ok(fs.existsSync(path.join(ws.root, ".agents/skills/hiring/SKILL.md")), "the mirror they read is written")
    for (const f of ["AGENTS.md", "GEMINI.md"]) {
      const text = readFile(ws.root, f)
      assert.doesNotMatch(text, /SKILL-TRIGGER-TEXT|^- `hiring` — /m, `${f} must not repeat what the harness lists`)
      assert.match(text, /`\.agents\/skills\/`/, `${f} still says where the skills are`)
      assert.match(text, /this harness lists each skill's name and description itself/, f)
    }
    assert.match(
      readFile(ws.root, ".cursor/rules/dreamteamer.mdc"),
      /^- `hiring` — Use when a role is opened and SKILL-TRIGGER-TEXT applies\.$/m,
      "the Cursor rule keeps the list"
    )
    assert.doesNotMatch(readFile(ws.root, "CLAUDE.md"), /SKILL-TRIGGER-TEXT|\.agents\/skills/)
  })

  test("no harness but claude-code discovers commands: the commands list stays in the other three files", () => {
    const ws = build()
    for (const f of ["AGENTS.md", "GEMINI.md", ".cursor/rules/dreamteamer.mdc"])
      assert.match(readFile(ws.root, f), /^- `\/open-role` — Open a role\.$/m, f)
    assert.doesNotMatch(readFile(ws.root, "CLAUDE.md"), /open-role/)
  })
})

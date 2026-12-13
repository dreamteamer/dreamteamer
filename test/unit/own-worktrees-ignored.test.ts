// This repository ignores the folder it tells every workspace to ignore (cr-rnd-004). `dt init` writes `.worktrees/`
// into a new workspace's .gitignore, and a change to the engine is built in a linked worktree at
// `.worktrees/<name>` of this checkout. Without the line the main checkout shows the folder as untracked; and ESLint
// does not read .gitignore, so without its own entry `npm run lint` walks into every worktree and fails on files of
// another branch (measured: 2 of 643 linted files, exit 1, with one probe file planted there).
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ESLint } from "eslint"

const ROOT = join(import.meta.dirname, "..", "..")
const lines = (name: string) =>
  readFileSync(join(ROOT, name), "utf8")
    .split("\n")
    .map(l => l.trim())

test(".gitignore names .worktrees/, the folder dt init makes every workspace ignore", () => {
  assert.ok(lines(".gitignore").includes(".worktrees/"), "the line `.worktrees/` in this repository's own .gitignore")
  // the convention is the engine's own: the template a new workspace gets carries the same line
  assert.match(readFileSync(join(ROOT, "src", "init", "init.ts"), "utf8"), /^\.worktrees\/$/m)
})

test("ESLint does not lint a linked worktree: it reads its own ignores, not .gitignore", async () => {
  const eslint = new ESLint({ cwd: ROOT })
  assert.equal(await eslint.isPathIgnored(join(ROOT, ".worktrees", "some-change", "src", "anything.ts")), true)
  assert.equal(await eslint.isPathIgnored(join(ROOT, ".worktrees", "some-change", "test", "unit", "x.test.ts")), true)
  // and still lints the engine itself
  assert.equal(await eslint.isPathIgnored(join(ROOT, "src", "init", "init.ts")), false)
})

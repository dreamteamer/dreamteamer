// Shared by the row-collection tests (`storage.format: csv`): what a write may leave behind, and a
// `dt` run that a preload stops at one write step.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { ENGINE_ROOT, git, SPAWN_TIMEOUT_MS } from "./ws.ts"
import type { CliResult, Fixture } from "./ws.ts"

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
const KILL = path.join(ENGINE_ROOT, "test", "helpers", "killAt.ts")

/** Every path git sees in the fixture, ignored ones included — taken before the writes, for `onlyRows`. */
export const gitPaths = (fx: Fixture): Set<string> =>
  new Set(
    git(fx.root, ["status", "--porcelain=v1", "--untracked-files=all", "--ignored"])
      .split("\n")
      .filter(Boolean)
      .map(l => l.replace(/^.{1,2} /, "")) // `git()` trims, so the first line may have lost its leading space
  )

/**
 * After a write or a kill: each row collection's folder holds row files only (`leftover`: the temp file
 * a kill may name), and the repository gained nothing but records under `data/<collection>/` and
 * `.gitattributes` — no index, sidecar or manifest anywhere.
 */
export function onlyRows(
  fx: Fixture,
  before: Set<string>,
  rows: Record<string, string>,
  others: string[] = [],
  leftover?: RegExp
): void {
  for (const [c, suffix] of Object.entries(rows)) {
    const dir = path.join(fx.root, "data", c)
    if (!fs.existsSync(dir)) continue
    for (const f of fs.readdirSync(dir, { recursive: true }).map(String)) {
      if (fs.statSync(path.join(dir, f)).isDirectory()) continue
      assert.ok(f.endsWith(`.${suffix}.csv`) || leftover?.test(path.basename(f)), `${c}: ${f} is not a row file`)
    }
  }
  const data = [...Object.keys(rows), ...others].map(c => `data/${c}/`)
  for (const p of gitPaths(fx))
    if (!before.has(p))
      // a compiled descriptor is build output a schema verb's compile writes, not a file beside the data
      assert.ok(
        p === ".gitattributes" || p.startsWith(".dreamteamer/collections/") || data.some(d => p.startsWith(d)),
        `the repository gained ${p}`
      )
}

/** `dt …` in the fixture, stopped by the kill preload at `at` (`<step>:<file name>[#n]`, see killAt.ts). */
export function dtKilled(fx: Fixture, at: string, ...args: string[]): CliResult {
  const r = spawnSync(process.execPath, ["--import", KILL, BIN, ...args], {
    cwd: fx.root,
    env: { ...process.env, DT_TEST_KILL_AT: at },
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT_MS,
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }
}

/** The write lock a killed process left behind; the engine takes it over after 30 s, a test does not wait. */
export const dropLock = (fx: Fixture): void => fs.rmSync(fx.store.writeLockPath(), { recursive: true, force: true })

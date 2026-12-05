// cr-dt-012 Task 8: dt env move is the only mover — a key already in .env keeps winning and dt env set
// writes that .env; move refuses a target that already holds the key. Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, run, writeUserFile } from "./cr-dt-012-lib.ts"

const sourceOf = (fx: { root: string; home: string }, key: string): string | null =>
  JSON.parse(run(fx, ["env", "--json"]).stdout).rows.find((r: { key: string }) => r.key === key).source

test("cr-dt-012 l11-env-value-stays-move-only: a key in .env keeps winning, set writes that .env, only move --to user moves it", () => {
  const fx = envFixture({ dotenv: "LAYERS_KEY=in-dotenv-synthetic\n" })
  const dotenv = path.join(fx.root, ".env")
  assert.equal(sourceOf(fx, "LAYERS_KEY"), "workspace")
  const set = run(fx, ["env", "set", "LAYERS_KEY=rewritten-synthetic"])
  assert.equal(set.code, 0, set.out)
  assert.match(set.out, /LAYERS_KEY written to this workspace's \.env/)
  assert.match(fs.readFileSync(dotenv, "utf8"), /^LAYERS_KEY=rewritten-synthetic$/m)
  assert.ok(!fs.existsSync(fx.userFile), "the user file was not touched")
  assert.equal(sourceOf(fx, "LAYERS_KEY"), "workspace")
  const move = run(fx, ["env", "move", "LAYERS_KEY", "--to", "user"])
  assert.equal(move.code, 0, move.out)
  assert.match(
    move.out,
    /1 key moved from this workspace's \.env to the user file · other workspaces without their own value now read this/
  )
  assert.match(move.out, /code outside the engine and its modules that opens \.env itself will no longer find it there/)
  assert.doesNotMatch(fs.readFileSync(dotenv, "utf8"), /LAYERS_KEY/)
  assert.match(fs.readFileSync(fx.userFile, "utf8"), /^LAYERS_KEY=rewritten-synthetic$/m)
  assert.equal(sourceOf(fx, "LAYERS_KEY"), "user")
})

test("cr-dt-012 p-move-refuses-occupied: dt env move refuses when the target already holds the key, and writes nothing", () => {
  const fx = envFixture({ dotenv: "LAYERS_KEY=in-dotenv-synthetic\n" })
  writeUserFile(fx.home, "LAYERS_KEY=in-user-synthetic\n")
  const before = { dotenv: fs.readFileSync(path.join(fx.root, ".env")), user: fs.readFileSync(fx.userFile) }
  const r = run(fx, ["env", "move", "LAYERS_KEY", "--to", "user"])
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /LAYERS_KEY is already in the user file — unset it there first/)
  assert.deepEqual(fs.readFileSync(path.join(fx.root, ".env")), before.dotenv)
  assert.deepEqual(fs.readFileSync(fx.userFile), before.user)
  const noTo = run(fx, ["env", "move", "LAYERS_KEY"])
  assert.equal(noTo.code, 2, noTo.out)
})

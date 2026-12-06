// cr-dt-012 held-out h3 (written by the test stage, not the builders): a linked worktree whose .env is a
// relative link, an absolute link, a dangling link, or a link into another worktree. Only a link that
// resolves to the primary checkout's .env is written through — by dt env set --workspace and by dt setup —
// and stays a link; the others are refused naming the link, nothing is written anywhere, the link is
// unchanged, and no temporary file is left beside any target. Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { freshHome, linkedWorktree, probeFixture, run } from "./cr-dt-012-lib.ts"

const listing = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [])
const textOr = (file: string): string | null => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null)

test("cr-dt-012 h3-worktree-link-shapes: only a worktree .env link resolving to the primary's .env is written through; a dangling link or a link into another worktree is refused and nothing is written", () => {
  const fx = probeFixture()
  const primaryEnv = path.join(fx.root, ".env")
  fs.writeFileSync(primaryEnv, "OTHER_KEY=kept\n")
  const a = linkedWorktree(fx)
  const b = linkedWorktree(fx)
  const bEnv = path.join(b.root, ".env")
  fs.rmSync(bEnv)
  fs.writeFileSync(bEnv, "B_ONLY=b-synthetic\n")
  const missingDir = fs.mkdtempSync(path.join(freshHome(), "nowhere-"))
  const aEnv = path.join(a.root, ".env")

  // the relative link is computed between real paths: the kernel resolves it from the link's real folder,
  // and a temp folder reached through a symlink (/var → /private/var on macOS) would shift it a level
  const shapes: [string, string, boolean][] = [
    ["relative link to the primary's .env", path.relative(fs.realpathSync(a.root), fs.realpathSync(primaryEnv)), true],
    ["absolute link to the primary's .env", primaryEnv, true],
    ["dangling link", path.join(missingDir, ".env"), false],
    ["link to B's regular .env", bEnv, false],
  ]
  let n = 0
  for (const [shape, target, writes] of shapes) {
    fs.rmSync(aEnv, { force: true })
    fs.symlinkSync(target, aEnv)
    const dirs = [fx.root, a.root, b.root, missingDir]
    const before = {
      listings: dirs.map(listing),
      primary: textOr(primaryEnv),
      b: textOr(bEnv),
      user: textOr(fx.userFile),
    }
    const value = `SNTH3-env-${++n}`
    const setupValue = `SNTH3-setup-${n}`
    const set = run(a, ["env", "set", `PROBE_LABEL=${value}`, "--workspace"])
    const afterSet = textOr(primaryEnv)
    const setup = run(a, ["setup", "probe", "--input", `label=${setupValue}`])
    const lst = fs.lstatSync(aEnv)
    assert.ok(lst.isSymbolicLink(), `${shape}: A/.env is still a link`)
    if (writes) {
      assert.equal(set.code, 0, `${shape}: dt env set --workspace writes through:\n${set.out}`)
      assert.match(
        afterSet ?? "",
        new RegExp(`^PROBE_LABEL=${value}$`, "m"),
        `${shape}: dt env set wrote the primary's .env`
      )
      assert.ok([0, 3].includes(setup.code as number), `${shape}: dt setup:\n${setup.out}`)
      assert.match(setup.out, /wrote \.env/, `${shape}: dt setup writes through:\n${setup.out}`)
      assert.equal(fs.realpathSync(aEnv), fs.realpathSync(primaryEnv), `${shape}: still resolves to the primary's .env`)
      const primary = fs.readFileSync(primaryEnv, "utf8")
      assert.match(primary, new RegExp(`^PROBE_LABEL=${setupValue}$`, "m"), `${shape}: the primary's .env holds it`)
      assert.match(primary, /^OTHER_KEY=kept$/m, `${shape}: the primary's other lines kept`)
      assert.equal(textOr(bEnv), before.b, `${shape}: B untouched`)
    } else {
      assert.notEqual(set.code, 0, `${shape}: dt env set --workspace is refused:\n${set.out}`)
      assert.match(set.out, /\.env/, `${shape}: the refusal names the link:\n${set.out}`)
      assert.match(set.out, /link/i, `${shape}: the refusal names the link:\n${set.out}`)
      assert.doesNotMatch(setup.out, /wrote \.env/, `${shape}: dt setup writes nothing:\n${setup.out}`)
      assert.equal(fs.readlinkSync(aEnv), target, `${shape}: the link is unchanged`)
      assert.deepEqual(
        { primary: textOr(primaryEnv), b: textOr(bEnv), user: textOr(fx.userFile) },
        { primary: before.primary, b: before.b, user: before.user },
        `${shape}: nothing written anywhere`
      )
      assert.ok(!fs.existsSync(path.join(missingDir, ".env")), `${shape}: the dangling target was not created`)
    }
    for (const out of [set.out, setup.out]) assert.doesNotMatch(out, /SNTH3/, `${shape}: no value printed:\n${out}`)
    assert.deepEqual(dirs.map(listing), before.listings, `${shape}: no file left beside any target`)
  }
})

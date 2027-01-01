// Test-only preload (`node --import`): stops the process at one write step, as a kill would. Nothing in
// `src` knows it exists. DT_TEST_KILL_AT=<step>:<file name>[#n] — the n-th (default 1st) write to the
// file of that name:
//   torn    the temp file is half written, then the process dies (the file itself was never touched)
//   before  the temp file is whole and the process dies before it is renamed over the file
//   after   the process dies right after the rename: the file holds the new text
import fs from "node:fs"
import path from "node:path"

const spec = /^(torn|before|after):([^#]+)(?:#(\d+))?$/.exec(process.env.DT_TEST_KILL_AT ?? "")
if (spec) {
  const [, step, name, nth = "1"] = spec
  let seen = 0
  const due = () => ++seen === Number(nth)
  const die = () => process.exit(9)
  const { renameSync, writeFileSync } = fs
  fs.renameSync = ((from, to) => {
    if (path.basename(String(to)) !== name || step === "torn") return renameSync(from, to)
    if (!due()) return renameSync(from, to)
    if (step === "before") die()
    renameSync(from, to)
    die()
  }) as typeof fs.renameSync
  fs.writeFileSync = ((file, data, ...rest) => {
    if (step === "torn" && path.basename(String(file)).startsWith(`.${name}.tmp-`) && due()) {
      writeFileSync(file, String(data).slice(0, String(data).length >> 1))
      die()
    }
    return writeFileSync(file, data, ...rest)
  }) as typeof fs.writeFileSync
}

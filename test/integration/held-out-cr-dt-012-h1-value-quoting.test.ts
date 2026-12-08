// cr-dt-012 held-out h1 (written by the test stage, not the builders): a value holding =, #, quotes, a
// trailing space or a newline, piped into either file with --stdin, reads back exactly through dt resolve —
// or the write is refused naming the rule, exit 1, the file unchanged. A value is never silently changed,
// and no write prints it. Every value and layer runs before the verdict, so a failure lists them all.
// Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, run } from "./cr-dt-012-lib.ts"

const VALUES: [string, string][] = [
  ["equals", "SNTA=b=c"],
  ["hash", "SNTB # not a comment"],
  ["double quote", 'SNTC say "hi" there'],
  ["single quote", "SNTD it's mine"],
  ["trailing space", "SNTE trailing "],
  ["two lines", "SNTF line one\nSNTF line two"],
]

const bytesOf = (file: string): Buffer | null => (fs.existsSync(file) ? fs.readFileSync(file) : null)
const same = (a: Buffer | null, b: Buffer | null) => (a === null ? b === null : b !== null && a.equals(b))

test("cr-dt-012 h1-value-quoting-round-trip: a value holding =, #, quotes, a trailing space or a newline reads back exactly through dt resolve, or is refused by rule with the file unchanged", () => {
  const fx = envFixture({ pkg: { vars: ["LAYERS_KEY"] } })
  const files = { user: fx.userFile, workspace: path.join(fx.root, ".env") }
  const outcomes: string[] = []
  const problems: string[] = []
  for (const layer of ["user", "workspace"] as const) {
    const otherFile = files[layer === "user" ? "workspace" : "user"]
    for (const [label, value] of VALUES) {
      const what = `${layer} · ${label}`
      const before = bytesOf(files[layer])
      const other = bytesOf(otherFile)
      const w = run(fx, ["env", "set", "LAYERS_KEY", "--stdin", `--${layer}`], { input: value })
      if (/SNT[A-F]/.test(w.out))
        problems.push(`${what}: the write's output carries the value: ${JSON.stringify(w.out)}`)
      if (!same(bytesOf(otherFile), other)) problems.push(`${what}: the other file changed`)
      if (w.code === 0) {
        const r = run(fx, ["resolve", "${env:LAYERS_KEY}"])
        const file = JSON.stringify(fs.readFileSync(files[layer], "utf8"))
        if (r.code !== 0) problems.push(`${what}: written, then dt resolve exits ${r.code}: ${r.out}`)
        else if (r.stdout !== `${value}\n`)
          problems.push(
            `${what}: written (exit 0) but silently changed — sent ${JSON.stringify(value)}, dt resolve reads ${JSON.stringify(r.stdout.slice(0, -1))}; file: ${file}`
          )
        else outcomes.push(`${what}: round-trip`)
      } else {
        const first = w.out.trim().split("\n")[0]
        if (w.code !== 1) problems.push(`${what}: refused with exit ${w.code}, not 1: ${first}`)
        if (!/LAYERS_KEY/.test(w.out)) problems.push(`${what}: the refusal does not name the key: ${first}`)
        if (!same(bytesOf(files[layer]), before)) problems.push(`${what}: refused, yet the file changed`)
        outcomes.push(`${what}: refused (${first})`)
      }
    }
  }
  console.log(outcomes.join("\n"))
  assert.deepEqual(problems, [], problems.join("\n"))
})

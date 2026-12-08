// cr-dt-012 held-out h5 (written by the test stage, not the builders): one key two modules declare, one
// with secret: true and one with no secret field, is listed under both and treated as a secret everywhere —
// never on a command line, muted at the prompt, piped with --stdin, refused by dt resolve, never printed.
// secret: true against secret: false is refused at compile, naming both. Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, inside, run } from "./cr-dt-012-lib.ts"
import type { EnvFixture } from "./cr-dt-012-lib.ts"
import { fakeTty } from "../helpers/fakeTty.ts"
import { ttyIO } from "../../src/setup/ttyIO.ts"
import { envCommand } from "../../src/commands/envCommand.ts"

type Row = { module: string; key: string; also: string[]; secret: boolean; source: string | null }

const shared = () =>
  envFixture({
    layersPkg: { env: [{ name: "SHARED_KEY", description: "a synthetic shared key", secret: true }] },
    plainEnv: ["SHARED_KEY"],
    pkg: { vars: ["SHARED_KEY"] },
  })

async function atTerminal(fx: EnvFixture, args: string[], when?: RegExp, type?: string) {
  const { keyboard, screen } = fakeTty()
  const io = ttyIO({ input: keyboard, output: screen })
  const logged: string[] = []
  const log = console.log
  const err = console.error
  console.log = (...a: unknown[]) => void logged.push(a.join(" "))
  console.error = (...a: unknown[]) => void logged.push(a.join(" "))
  try {
    const running = inside(fx.root, fx.home, () => envCommand(args, { io }))
    if (when) {
      await screen.shows(when)
      keyboard.write(`${type}\r`)
    }
    return { code: await running, screen: screen.text, out: `${screen.text}\n${logged.join("\n")}` }
  } finally {
    console.log = log
    console.error = err
    io.close()
  }
}

test("cr-dt-012 h5-shared-key-one-secret: a key two modules declare, one with secret: true, is listed under both and treated as a secret everywhere", async () => {
  const fx = shared()
  const outs: string[] = []
  const keep = <T extends { out: string }>(r: T): T => (outs.push(r.out), r)

  const json = keep(run(fx, ["env", "--json"]))
  assert.equal(json.code, 0, json.out)
  const rows = (JSON.parse(json.stdout).rows as Row[]).filter(r => r.key === "SHARED_KEY")
  // the workspace's own dreamteamer.vars (which dt resolve needs) is a third declarer, listed as "this workspace"
  assert.deepEqual(
    rows.map(r => r.module).sort(),
    ["@synthetic/layers", "@synthetic/plain", "this workspace"],
    JSON.stringify(rows)
  )
  const layers = rows.find(r => r.module === "@synthetic/layers") as Row
  const plain = rows.find(r => r.module === "@synthetic/plain") as Row
  assert.ok(
    layers.also.some(m => /plain/.test(m)),
    `layers' row names plain in also: ${JSON.stringify(layers)}`
  )
  assert.ok(
    plain.also.some(m => /layers/.test(m)),
    `plain's row names layers in also: ${JSON.stringify(plain)}`
  )
  assert.deepEqual(
    rows.map(r => r.secret),
    [true, true, true],
    `secret on every row: ${JSON.stringify(rows)}`
  )
  const text = keep(run(fx, ["env"]))
  assert.equal(text.code, 0, text.out)
  assert.equal(text.stdout.split("\n").filter(l => /^\s+SHARED_KEY\s/.test(l)).length, 3, text.stdout)

  const argv = keep(run(fx, ["env", "set", "SHARED_KEY=S3KRET-h5-argv"]))
  assert.equal(argv.code, 2, `KEY=VALUE with no terminal exits 2:\n${argv.out}`)
  const ttyArgv = await atTerminal(fx, ["set", "SHARED_KEY=S3KRET-h5-tty-argv"])
  outs.push(ttyArgv.out)
  assert.equal(ttyArgv.code, 2, `KEY=VALUE at a terminal exits 2:\n${ttyArgv.out}`)
  assert.ok(!fs.existsSync(fx.userFile) && !fs.existsSync(path.join(fx.root, ".env")), "nothing written yet")

  const piped = keep(run(fx, ["env", "set", "SHARED_KEY", "--stdin"], { input: "S3KRET-h5-piped" }))
  assert.equal(piped.code, 0, piped.out)
  assert.match(fs.readFileSync(fx.userFile, "utf8"), /^SHARED_KEY=S3KRET-h5-piped$/m)

  const typed = await atTerminal(
    fx,
    ["set", "SHARED_KEY"],
    /SHARED_KEY \(secret[^)]*\) → [^\n]*hidden/,
    "S3KRET-h5-typed"
  )
  outs.push(typed.out)
  assert.equal(typed.code, 0, typed.out)
  assert.match(fs.readFileSync(fx.userFile, "utf8"), /^SHARED_KEY=S3KRET-h5-typed$/m)

  const resolved = keep(run(fx, ["resolve", "${env:SHARED_KEY}"]))
  assert.equal(resolved.code, 2, `dt resolve refuses a secret:\n${resolved.out}`)
  assert.match(resolved.out, /SHARED_KEY/)

  for (const extra of [["env"], ["env", "--json"], ["doctor"], ["doctor", "--json"], ["status"]]) keep(run(fx, extra))
  for (const out of outs) assert.doesNotMatch(out, /S3KRET/, `no output carries the value:\n${out}`)
})

test("cr-dt-012 h5-shared-key-one-secret: secret: true on one declaration and secret: false on the other is refused at compile, naming both", () => {
  const fx = shared()
  const pkg = path.join(fx.root, "node_modules", "@synthetic", "plain", "package.json")
  const p = JSON.parse(fs.readFileSync(pkg, "utf8"))
  p.dreamteamer.env = [{ name: "SHARED_KEY", secret: false }]
  fs.writeFileSync(pkg, JSON.stringify(p))
  const c = run(fx, ["compile"])
  assert.notEqual(c.code, 0, c.out)
  assert.match(c.out, /SHARED_KEY/, c.out)
  assert.match(c.out, /@synthetic\/plain/, `names the plain declaration:\n${c.out}`)
  assert.match(c.out, /@synthetic\/layers/, `names the layers declaration:\n${c.out}`)
})

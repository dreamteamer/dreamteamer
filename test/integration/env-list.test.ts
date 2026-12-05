// cr-dt-012 Task 7: `dt env` lists every key each module needs — required or optional, its state and its
// source — and `--json` gives the same rows, never a value. `setupStatus` rows carry the same source.
// Reading writes no file and opens no socket. Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, run, withHome, writeUserFile, LAYERS_ITEMS } from "./cr-dt-012-lib.ts"
import { openWorkspace } from "../../src/openWorkspace.ts"
import { setupStatus } from "../../src/setup/items/setupStatus.ts"

type Row = {
  module: string
  key: string
  needed: string
  state: string
  source: string | null
  hides: string[]
  also: string[]
  secret: boolean
  secretPath: boolean
  scope: string
  target: string
  item?: string
}

const envJson = (fx: Parameters<typeof run>[0], args: string[] = [], env: Record<string, string> = {}) => {
  const r = run(fx, ["env", ...args, "--json"], { env })
  assert.equal(r.code, 0, r.out)
  return JSON.parse(r.stdout) as { userFile: string; rows: Row[]; takenAt: string }
}

/** A fixture with values spread over the three layers. */
function layered() {
  const fx = envFixture({ dotenv: "LAYERS_KEY=from-dotenv-synthetic\n" })
  const home = fs.mkdtempSync(path.join(process.env.DT_TEST_HOME as string, "layers-home-"))
  writeUserFile(fx.home, `LAYERS_HOME=${home}\nLAYERS_KEY=from-user-synthetic\nPLAIN_KEY=plain-synthetic\n`)
  return fx
}

test("cr-dt-012 l02-dt-env-per-module: every key appears under its module with needed, state and source; item states match dt list", () => {
  const fx = layered()
  const shell = { LAYERS_TOKEN: "S3KRET-l02" }
  const j = envJson(fx, [], shell)
  assert.ok(j.userFile.endsWith(path.join(".config", "dreamteamer", "env")), j.userFile)
  const row = (key: string) => j.rows.find(r => r.key === key) as Row
  for (const key of ["LAYERS_KEY", "LAYERS_HOME", "LAYERS_LANG", "LAYERS_TOKEN", "PLAIN_KEY"])
    assert.ok(row(key), `${key} is listed: ${JSON.stringify(j.rows)}`)
  assert.deepEqual(
    {
      module: row("LAYERS_KEY").module,
      needed: row("LAYERS_KEY").needed,
      source: row("LAYERS_KEY").source,
      hides: row("LAYERS_KEY").hides,
    },
    { module: "@synthetic/layers", needed: "required", source: "workspace", hides: ["user"] }
  )
  assert.equal(row("LAYERS_HOME").source, "user")
  assert.equal(row("LAYERS_TOKEN").source, "shell")
  assert.equal(row("LAYERS_TOKEN").secret, true)
  assert.equal(row("LAYERS_LANG").needed, "optional")
  assert.deepEqual(
    [row("PLAIN_KEY").module, row("PLAIN_KEY").state, row("PLAIN_KEY").source],
    ["@synthetic/plain", "set", "user"]
  )
  // each item key's row links its env record by ref, and its state is the one dt list env prints, read the
  // same minute
  assert.equal(row("LAYERS_KEY").item, "env/LAYERS_KEY")
  assert.equal(row("PLAIN_KEY").item, undefined, "a package.json-only key has no record")
  const listed = JSON.parse(run(fx, ["list", "env", "--json"], { env: shell }).stdout) as {
    id: string
    state: string
    env?: string
  }[]
  for (const r of j.rows.filter(x => x.item)) {
    const item = listed.find(i => `env/${i.id}` === r.item)
    assert.ok(item, `${r.item} is listed by dt list env`)
    assert.equal(r.state, item.state, `${r.key}: dt env and dt list env agree`)
  }
  // the listing: a block per module, each key with needed, state and source; never a value
  const text = run(fx, ["env"], { env: shell })
  assert.equal(text.code, 0, text.out)
  assert.match(text.stdout, /^user file: ~\/\.config\/dreamteamer\/env$/m)
  assert.match(text.stdout, /^layers\b/m)
  assert.match(text.stdout, /^plain\s+\(package\.json keys\)/m)
  assert.match(text.stdout, /^ {2}LAYERS_KEY\s+required\s+ready\s+workspace \(hides user\)/m)
  assert.match(text.stdout, /^ {2}LAYERS_TOKEN\s+required\s+ready\s+shell/m)
  assert.match(text.stdout, /^ {2}PLAIN_KEY\s+required\s+set\s+user/m)
  for (const out of [text.stdout, JSON.stringify(j)])
    assert.doesNotMatch(
      out,
      /from-dotenv-synthetic|from-user-synthetic|plain-synthetic|S3KRET|layers-home-/,
      "no value is shown"
    )
  // one module only
  const one = envJson(fx, ["plain"])
  assert.deepEqual([...new Set(one.rows.map(r => r.module))], ["@synthetic/plain"])
})

test("cr-dt-012 p-unset-falls-to-default: an unset optional item with a default reads ready from default; a required one reads missing", () => {
  const fx = envFixture({
    items: {
      ...LAYERS_ITEMS,
      LAYERS_REQ: { name: "Layers required", kind: "env-var", default: "fallback" },
    },
  })
  const j = envJson(fx)
  const row = (key: string) => j.rows.find(r => r.key === key) as Row
  assert.deepEqual([row("LAYERS_LANG").state, row("LAYERS_LANG").source], ["ready", "default"])
  assert.deepEqual([row("LAYERS_REQ").state, row("LAYERS_REQ").source], ["missing", null])
})

test("cr-dt-012 p-setupstatus-source: setupStatus rows carry env, source and hides equal to dt env's, and null, null, [] for a tool", async () => {
  const fx = layered()
  const shell = { LAYERS_LANG: "fr" }
  const j = envJson(fx, [], shell)
  const ws = await openWorkspace(fx.root)
  const before = process.env.LAYERS_LANG
  process.env.LAYERS_LANG = "fr"
  let items
  try {
    items = withHome(fx.home, () => setupStatus(ws)).items
  } finally {
    if (before === undefined) delete process.env.LAYERS_LANG
    else process.env.LAYERS_LANG = before
  }
  for (const key of ["LAYERS_KEY", "LAYERS_HOME", "LAYERS_LANG", "LAYERS_TOKEN"]) {
    const row = j.rows.find(r => r.key === key) as Row
    const item = items.find(i => i.env === key)
    assert.ok(item, `${key} has a setupStatus row`)
    assert.deepEqual(
      { env: item.env, source: item.source, hides: item.hides },
      { env: key, source: row.source, hides: row.hides },
      key
    )
  }
  assert.equal(j.rows.find(r => r.key === "LAYERS_LANG")?.source, "shell", "the shell-exported key is included")
  const tool = items.find(i => i.kind === "tool")
  assert.ok(tool)
  assert.deepEqual({ env: tool.env, source: tool.source, hides: tool.hides }, { env: null, source: null, hides: [] })
})

/** Every path under `dir` with its kind, mode, size and mtime: a new empty folder changes it too. */
function tree(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === ".git") continue
      const p = path.join(d, e.name)
      const st = fs.lstatSync(p)
      out.push(
        `${path.relative(dir, p)} ${e.isDirectory() ? "d" : e.isSymbolicLink() ? "l" : "f"} ${st.mode} ${st.size} ${st.mtimeMs}`
      )
      if (e.isDirectory()) walk(p)
    }
  }
  walk(dir)
  return out
}

test("cr-dt-012 p-env-reads-write-nothing: dt env and dt env <module> --json change no file, the user file's folder included, and open no socket", () => {
  const fx = envFixture({ dotenv: "LAYERS_KEY=x-synthetic\n" })
  const stub = path.join(fx.home, "..", `deny-net-${path.basename(fx.home)}.cjs`)
  fs.writeFileSync(
    stub,
    `const net = require("node:net")
const deny = () => { throw new Error("cr-dt-012: a socket was opened") }
net.connect = deny
net.createConnection = deny
net.Socket.prototype.connect = deny
`
  )
  const before = { home: tree(fx.home), ws: tree(fx.root) }
  assert.ok(!fs.existsSync(path.dirname(fx.userFile)), "no user file folder before")
  for (const args of [["env"], ["env", "layers", "--json"]]) {
    const r = run(fx, args, { node: ["--require", stub] })
    assert.equal(r.code, 0, `dt ${args.join(" ")}: ${r.out}`)
    assert.doesNotMatch(r.out, /a socket was opened/)
  }
  assert.ok(!fs.existsSync(path.dirname(fx.userFile)), "the user file's folder was not created")
  assert.deepEqual(tree(fx.home), before.home)
  assert.deepEqual(tree(fx.root), before.ws)
})

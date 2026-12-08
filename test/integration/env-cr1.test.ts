// cr-dt-012 code review round 1: one test per finding fixed. The muted prompt keeps no history; the shipped
// skills teach `dt env set` for a secret; `dt env add KEY --workspace <path>`, `--stdin` at a terminal and a
// flag a sub-verb does not read are refused with exit 2; setEnv refuses to replace a rows key whole; and
// line 3's sweep covers dt env's write verbs and holds dt status to its repo list. Invented names and
// values throughout; every path lies under the run's DT_TEST_HOME.
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { BIN, cliEnv, envFixture, freshHome, inside, run, withHome, writeUserFile } from "./cr-dt-012-lib.ts"
import type { EnvFixture } from "./cr-dt-012-lib.ts"
import { ENGINE_ROOT } from "../helpers/ws.ts"
import { fakeTty } from "../helpers/fakeTty.ts"
import { ttyIO } from "../../src/setup/ttyIO.ts"
import { envCommand } from "../../src/commands/envCommand.ts"
import { EnvRefusal, setEnv } from "../../src/setup/lib/env-write.ts"
import { openWorkspace } from "../../src/openWorkspace.ts"
import { extensionText } from "../../src/modules/lib/extensionText.ts"

const ROWS = { layersPkg: { env: [{ name: "LAYERS_ROWS", description: "synthetic rows", input: "rows" }] } }
const dotenvOf = (fx: { root: string }): string => {
  try {
    return fs.readFileSync(path.join(fx.root, ".env"), "utf8")
  } catch {
    return ""
  }
}
const userOf = (fx: EnvFixture): string => {
  try {
    return fs.readFileSync(fx.userFile, "utf8")
  } catch {
    return ""
  }
}
const tick = () => new Promise(r => setTimeout(r, 50))

test("cr-dt-012 cr1 history: a secret typed at the muted prompt is not recalled by the up arrow at a later prompt or consent question", async () => {
  const { keyboard, screen } = fakeTty()
  const io = ttyIO({ input: keyboard, output: screen })
  try {
    const input = { id: "token", kind: "string" as const, required: true, title: "token" }
    const secret = io.prompt(input, undefined, { muted: true })
    await screen.shows(/token \(hidden, enter to skip\): $/)
    keyboard.write("S3KRET-hist\r")
    assert.equal(await secret, "S3KRET-hist")
    assert.doesNotMatch(screen.text, /S3KRET/)
    // the next plain prompt: the up arrow recalls nothing, and Enter answers nothing (the default)
    const next = io.prompt({ id: "label", kind: "string", required: false, title: "label" }, "label-default")
    await screen.shows(/label \[label-default\]: /)
    keyboard.write("\x1b[A")
    await tick()
    assert.doesNotMatch(screen.text, /S3KRET/, "the up arrow drew the secret")
    keyboard.write("\r")
    assert.equal(await next, "label-default")
    // a consent question after it: the same
    const ask = io.ask({ id: "a", title: "write it", effects: [{ kind: "machine", detail: "synthetic" }] } as never, [
      "machine",
    ])
    await screen.shows(/run it\? \[y\/N\] /)
    keyboard.write("\x1b[A")
    await tick()
    assert.doesNotMatch(screen.text, /S3KRET/, "the up arrow drew the secret at the consent question")
    keyboard.write("\r")
    assert.equal(await ask, false)
  } finally {
    io.close()
  }
})

/** Every markdown file the engine ships under skills/. */
const shippedSkillFiles = (): string[] => {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith(".md")) out.push(p)
    }
  }
  walk(path.join(ENGINE_ROOT, "skills"))
  return out
}

test("cr-dt-012 cr1 skill-text: no shipped skill teaches --input for a secret; the setup and module references teach dt env set in a terminal", () => {
  // a secret-like input id: token, secret, password, key, api_key, credential… (the shapes isSecret names)
  const secretInput =
    /--input\s+[`'"]?([A-Za-z_]*(token|secret|password|passwd|api[_-]?key|credential|private[_-]?key)[A-Za-z_]*)=/i
  for (const file of shippedSkillFiles()) {
    const text = fs.readFileSync(file, "utf8")
    const rel = path.relative(ENGINE_ROOT, file)
    assert.doesNotMatch(text, /--input token=/, `${rel} teaches --input token=`)
    const hit = text.match(secretInput)
    assert.equal(hit, null, `${rel} teaches a secret on a command line: ${hit?.[0]}`)
  }
  const refs = path.join(ENGINE_ROOT, "skills/using-dreamteamer/references")
  const module = fs.readFileSync(path.join(refs, "writing-a-module.md"), "utf8")
  const setup = fs.readFileSync(path.join(refs, "setup.md"), "utf8")
  assert.match(module, /dt env set ACME_TOKEN/)
  assert.match(setup, /dt env set <KEY>/)
  assert.match(setup, /never `--input` for a secret/i)
  assert.match(module, /never with `--input`/)
})

test("cr-dt-012 cr2 extending-md: no document in the engine repository shows a secret given with --input; EXTENDING.md names dt env set <KEY>, as the scaffold does", () => {
  const secretInput =
    /--input\s+[`'"]?([A-Za-z_]*(token|secret|password|passwd|api[_-]?key|credential|private[_-]?key)[A-Za-z_]*)=/i
  for (const rel of ["EXTENDING.md", "README.md"]) {
    const text = fs.readFileSync(path.join(ENGINE_ROOT, rel), "utf8")
    const hit = text.match(secretInput)
    assert.equal(hit, null, `${rel} shows a secret on a command line: ${hit?.[0]}`)
  }
  const guide = fs.readFileSync(path.join(ENGINE_ROOT, "EXTENDING.md"), "utf8")
  // the unit shown is "the one the scaffold wrote": its fix line is the scaffold's
  const scaffold = extensionText({ id: "northwind" })
  const fix = scaffold.match(/fix: '([^']+)'/)?.[1]
  assert.equal(fix, "dt env set NORTHWIND_TOKEN")
  assert.ok(guide.includes(`fix: '${fix}'`), "EXTENDING.md's unit has the scaffold's fix line")
  assert.match(guide, /Whoever installs the module runs `npx dreamteamer env set NORTHWIND_TOKEN`/)
  assert.match(guide, /--stdin/, "a password manager pipes it")
})

test("cr-dt-012 cr1 add-workspace-path: dt env add KEY --workspace <path> exits 2 naming dt -w <path> env add, and writes nothing", () => {
  const fx = envFixture(ROWS)
  fs.writeFileSync(path.join(fx.root, ".env"), "LAYERS_ROWS=row-one\n")
  const other = envFixture(ROWS)
  const r = run(fx, ["env", "add", "LAYERS_ROWS", "--workspace", other.root])
  assert.equal(r.code, 2, r.out)
  assert.match(r.out, /dt -w <path> env add/)
  assert.equal(dotenvOf(fx), "LAYERS_ROWS=row-one\n", "this workspace's .env is unchanged")
  assert.equal(dotenvOf(other), "", "the other workspace is untouched")
  // a row before the bare flag still appends to this workspace's .env
  const ok = run(fx, ["env", "add", "LAYERS_ROWS", "row-two", "--workspace"])
  assert.equal(ok.code, 0, ok.out)
  assert.match(dotenvOf(fx), /row-one\nrow-two/)
})

test("cr-dt-012 cr2 workspace-before-key: dt env set|unset|add --workspace KEY… writes this workspace's .env as with the flag after the key; a path after the flag still exits 2", () => {
  const fx = envFixture(ROWS)
  const set = run(fx, ["env", "set", "--workspace", "LAYERS_KEY=before-synthetic"])
  assert.equal(set.code, 0, set.out)
  assert.match(dotenvOf(fx), /^LAYERS_KEY=before-synthetic$/m)
  assert.ok(!fs.existsSync(fx.userFile), "the user file is not written")
  const add = run(fx, ["env", "add", "--workspace", "LAYERS_ROWS", "row-before"])
  assert.equal(add.code, 0, add.out)
  assert.match(dotenvOf(fx), /^LAYERS_ROWS=row-before$/m)
  const unset = run(fx, ["env", "unset", "--workspace", "LAYERS_KEY"])
  assert.equal(unset.code, 0, unset.out)
  assert.doesNotMatch(dotenvOf(fx), /LAYERS_KEY/)
  // a word after the bare flag that is no key, nor KEY=VALUE, is a path meant for the global flag
  const other = envFixture(ROWS)
  for (const args of [
    ["env", "set", "LAYERS_KEY=after-synthetic", "--workspace", other.root],
    ["env", "set", "--workspace", other.root, "LAYERS_KEY=after-synthetic"],
    ["env", "unset", "--workspace", "../elsewhere", "LAYERS_ROWS"],
    ["env", "add", "--workspace", other.root, "LAYERS_ROWS", "row-after"],
  ]) {
    const r = run(fx, args)
    assert.equal(r.code, 2, `dt ${args.join(" ")}: ${r.out}`)
    assert.match(r.out, /dt -w <path> env (set|unset|add)/)
  }
  assert.doesNotMatch(dotenvOf(fx), /after-synthetic|row-after/, "nothing written here")
  assert.equal(dotenvOf(other), "", "nor there")
})

test("cr-dt-012 cr1 stdin-terminal: dt env set KEY --stdin with a terminal on stdin exits 2 naming the pipe, never reading or echoing", async () => {
  const fx = envFixture()
  const { keyboard, screen } = fakeTty()
  const io = ttyIO({ input: keyboard, output: screen })
  const errors: string[] = []
  const error = console.error
  console.error = (...a: unknown[]) => void errors.push(a.join(" "))
  // a read of fd 0 here would block on the terminal (or this runner's stdin): it fails the test instead
  const read = fs.readFileSync
  fs.readFileSync = ((p: unknown, ...rest: unknown[]) => {
    if (p === 0) throw new Error("read the terminal as if it were a pipe")
    return (read as (...a: unknown[]) => unknown)(p, ...rest)
  }) as typeof fs.readFileSync
  let code: number
  try {
    code = await inside(fx.root, fx.home, () => envCommand(["set", "LAYERS_TOKEN", "--stdin"], { io }))
  } finally {
    fs.readFileSync = read
    console.error = error
    io.close()
  }
  assert.equal(code, 2, errors.join("\n"))
  assert.match(errors.join("\n"), /--stdin reads a pipe; in a terminal run dt env set LAYERS_TOKEN/)
  assert.doesNotMatch(screen.text, /hidden/, "no prompt drawn")
  assert.ok(!fs.existsSync(fx.userFile), "nothing written")
  // the real binary on a pseudo-terminal: the same refusal, never EAGAIN
  const script = spawnSync("script", ["-q", "/dev/null", "true"], { encoding: "utf8" })
  if (process.platform === "darwin" && script.status === 0) {
    const r = spawnSync("script", ["-q", "/dev/null", process.execPath, BIN, "env", "set", "LAYERS_TOKEN", "--stdin"], {
      cwd: fx.root,
      encoding: "utf8",
      timeout: 30_000,
      killSignal: "SIGKILL",
      input: "",
      env: cliEnv(fx.home),
    })
    const out = (r.stdout ?? "") + (r.stderr ?? "")
    assert.match(out, /--stdin reads a pipe; in a terminal run dt env set LAYERS_TOKEN/, out)
    assert.doesNotMatch(out, /EAGAIN/)
    assert.ok(!fs.existsSync(fx.userFile), "nothing written")
  }
})

test("cr-dt-012 cr1 setenv-rows: setEnv on a rows key without append refuses with code rows-key and exit 2, writing nothing", async () => {
  const fx = envFixture(ROWS)
  const held = `LAYERS_ROWS="row-one\nrow-two"\n`
  writeUserFile(fx.home, held)
  const ws = await openWorkspace(fx.root)
  withHome(fx.home, () => {
    assert.throws(
      () => setEnv(ws, "LAYERS_ROWS", "whole", { layer: "user" }),
      (e: unknown) => e instanceof EnvRefusal && e.code === "rows-key" && e.exit === 2 && /LAYERS_ROWS/.test(e.message)
    )
    assert.equal(userOf(fx), held, "the rows are unchanged")
    const r = setEnv(ws, "LAYERS_ROWS", "row-three", { layer: "user", append: true })
    assert.equal(r.rows, 3)
  })
})

test("cr-dt-012 cr1 unread-flags: each dt env sub-verb refuses a flag it does not read with exit 2, naming it", () => {
  const fx = envFixture({ dotenv: "LAYERS_KEY=k1\n" })
  const cases: [string[], string][] = [
    [["env", "--user"], "--user"],
    [["env", "--stdin"], "--stdin"],
    [["env", "--to", "user"], "--to"],
    [["env", "move", "LAYERS_KEY", "--to", "user", "--workspace"], "--workspace"],
    [["env", "move", "LAYERS_KEY", "--to", "user", "--stdin"], "--stdin"],
    [["env", "move", "LAYERS_KEY", "--to", "user", "--user"], "--user"],
    [["env", "unset", "LAYERS_KEY", "--stdin"], "--stdin"],
    [["env", "unset", "LAYERS_KEY", "--to", "user"], "--to"],
    [["env", "set", "LAYERS_KEY=k2", "--to", "user"], "--to"],
    [["env", "set", "LAYERS_KEY=k2", "--to=user"], "--to"],
  ]
  for (const [args, flag] of cases) {
    const r = run(fx, args)
    assert.equal(r.code, 2, `dt ${args.join(" ")}: ${r.out}`)
    assert.ok(r.out.includes(flag), `dt ${args.join(" ")} does not name ${flag}: ${r.out}`)
  }
  assert.equal(dotenvOf(fx), "LAYERS_KEY=k1\n", "nothing was written")
  assert.ok(!fs.existsSync(fx.userFile), "nothing was moved")
  // the flags each one reads still work
  assert.equal(run(fx, ["env", "--json"]).code, 0)
  assert.equal(run(fx, ["env", "move", "LAYERS_KEY", "--to", "user", "--json"]).code, 0)
})

/** A unit whose rows name keys only, a secret-path input, and a rows key: the sweep's fixture. */
const SWEEP_ENTRY = `export const apiVersion = 1
const rows = ctx => [
  { id: "sentinel.token", status: ctx.env.LAYERS_TOKEN ? "configured" : "missing", title: "sentinel token", detail: ctx.env.LAYERS_TOKEN ? "set" : "not set", fix: "dt env set LAYERS_TOKEN" },
]
export default function activate() {
  return { setup: [{ id: "sentinel", version: 1, inputs: [
    { id: "spath", kind: "secret-path", env: "LAYERS_SPATH", required: false, title: "key file" },
  ], inspect: ctx => ({ checks: rows(ctx) }), plan: ctx => ({ checks: rows(ctx), actions: [], needs: [] }) }] }
}
`

function sweepFixture(): EnvFixture {
  const fx = envFixture({
    layersPkg: {
      extension: "./entry.js",
      vars: [{ name: "LAYERS_SPATH", input: "secret-path" }],
      env: [{ name: "LAYERS_ROWS", description: "synthetic rows", input: "rows" }],
    },
    layersFiles: { "entry.js": SWEEP_ENTRY },
    pkg: { vars: ["LAYERS_TOKEN", "LAYERS_SPATH", "LAYERS_HOME"] },
  })
  const repo = run(fx, [
    "add",
    "repos",
    "sweep-repo",
    "--url",
    "https://example.invalid/sweep.git",
    "--path",
    "${env:LAYERS_HOME}/sweep-repo",
  ])
  assert.equal(repo.code, 0, repo.out)
  return fx
}

/** dt status without its repo list — the one place line 3 lets the ordinary path appear. */
const outsideRepoList = (out: string): string =>
  out
    .split("\n")
    .filter(l => !/^ {2}absent: \S+ → /.test(l))
    .join("\n")

test("cr-dt-012 cr1 sweep: dt env set, add, unset and move (and --json) print no sentinel from any layer; dt status prints the ordinary path only in its repo list", () => {
  let n = 0
  for (const layer of ["shell", "workspace", "user"] as const) {
    n++
    const fx = sweepFixture()
    const base = freshHome()
    const tag = (s: string) => `${s}-w${n}`
    const values = {
      LAYERS_TOKEN: tag("S3KRET"),
      LAYERS_SPATH: `${base}/${tag("SPATH")}`,
      LAYERS_HOME: `${base}/${tag("OPATH")}`,
      LAYERS_ROWS: tag("ROW"),
    }
    const text = Object.entries(values)
      .map(([k, v]) => `${k}=${v}\n`)
      .join("")
    const env = layer === "shell" ? values : {}
    if (layer === "workspace") fs.writeFileSync(path.join(fx.root, ".env"), text)
    if (layer === "user") writeUserFile(fx.home, text)
    const outs: [string, string][] = []
    const sweep = (args: string[], codes: number[] = [0], input = "") => {
      const r = run(fx, args, { env, input })
      assert.ok(codes.includes(r.code as number), `dt ${args.join(" ")} (${layer}): exit ${r.code}\n${r.out}`)
      outs.push([args.join(" "), r.out])
      return r
    }
    const status = sweep(["status"])
    assert.match(status.out, new RegExp(`absent: sweep-repo → \\S*/${tag("OPATH")}/sweep-repo`))
    // the writes: a non-secret value, a secret piped, a rows add, refused rule and relative-path values
    sweep(["env", "set", `LAYERS_HOME=${base}/${tag("OPATH")}-new`])
    sweep(["env", "set", `LAYERS_HOME=${base}/${tag("OPATH")}-json`, "--json"])
    sweep(["env", "set", "LAYERS_TOKEN", "--stdin"], [0], `${tag("S3KRET")}-new\n`)
    sweep(["env", "set", "LAYERS_TOKEN", "--stdin", "--json"], [0], `${tag("S3KRET")}-json\n`)
    sweep(["env", "set", `LAYERS_LANG=${tag("OPATH")}-lang`], [1])
    sweep(["env", "set", `LAYERS_HOME=${tag("OPATH")}-rel`, "--user"], [1, 2])
    sweep(["env", "add", "LAYERS_ROWS", `${tag("ROW")}-new`])
    sweep(["env", "add", "LAYERS_ROWS", "--stdin", "--json"], [0], `${tag("ROW")}-json\n`)
    // the move, both ways (once in --json), then the unsets
    const there = layer === "workspace" ? "user" : "workspace"
    const back = there === "user" ? "workspace" : "user"
    sweep(["env", "move", "LAYERS_HOME", "LAYERS_TOKEN", "LAYERS_ROWS", "--to", there])
    sweep(["env", "move", "LAYERS_HOME", "LAYERS_TOKEN", "LAYERS_ROWS", "--to", back, "--json"])
    sweep(["env", "move", "LAYERS_HOME", "--to", back], [1])
    sweep(["env", "unset", "LAYERS_HOME"])
    sweep(["env", "unset", "LAYERS_TOKEN", "--json"])
    sweep(["env", "unset", "LAYERS_ROWS"])
    for (const [what, out] of outs) {
      for (const s of ["S3KRET", "SPATH", "ROW"])
        assert.ok(!out.includes(tag(s)), `${layer}: dt ${what} printed the ${s} sentinel\n${out}`)
      const checked = what === "status" ? outsideRepoList(out) : out
      assert.ok(!checked.includes(tag("OPATH")), `${layer}: dt ${what} printed the ordinary path\n${out}`)
    }
  }
})

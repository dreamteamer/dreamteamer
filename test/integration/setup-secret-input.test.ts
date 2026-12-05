// cr-dt-012 Task 6 (line 18): a secret is never on a `dt setup` command line — `--input SECRET=v` exits 2
// before anything is read, with a terminal and without one, and writes nothing — and in a terminal
// `dt setup` and `dt install` ask for it with the muted prompt, so nothing typed is drawn. The terminal is
// the fake one the prompt's injection seam takes; invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { BIN, cliEnv, envFixture, run } from "./cr-dt-012-lib.ts"
import { PTY_AVAILABLE, ptyRun } from "../helpers/pty.ts"
import { ENGINE_ROOT } from "../helpers/ws.ts"
import { fakeTty } from "../helpers/fakeTty.ts"
import { ttyIO } from "../../src/setup/ttyIO.ts"
import { setupCommand } from "../../src/commands/setupCommand.ts"
import { setupAndCommit } from "../../src/setup/setupAndCommit.ts"
import { openWorkspace } from "../../src/openWorkspace.ts"

/** One unit whose input is a secret (declared `secret: true`), written into .env by the engine. */
const SECRET_UNIT = `export const apiVersion = 1
const inspect = ctx => ({ checks: [{ id: "syn.token", status: ctx.env.SYN_TOKEN ? "ready" : "missing", title: "token", detail: ctx.env.SYN_TOKEN ? "set" : "unset" }] })
const plan = (ctx, inputs) => ({ needs: inputs.token === undefined ? ["token"] : [], actions: [{ id: "write-token", title: "write SYN_TOKEN into .env", env: { SYN_TOKEN: inputs.token }, state: inputs.token === undefined ? "needs-input" : "ready" }] })
export default () => ({ setup: [{ id: "syn", version: 1, inputs: [{ id: "token", kind: "string", env: "SYN_TOKEN", required: true, title: "token", prompt: "The synthetic token" }], inspect, plan }] })
`
const fixture = () =>
  envFixture({
    items: {},
    plainEnv: null,
    layersPkg: {
      extension: "./entry.js",
      env: [{ name: "SYN_TOKEN", description: "a synthetic secret", secret: true }],
    },
    layersFiles: { "entry.js": SECRET_UNIT },
  })

const SENTINEL = "S3KRET-l18"

/** Run `fn` with the process in `dir`, as the CLI would be. */
async function inside<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const before = process.cwd()
  process.chdir(dir)
  try {
    return await fn()
  } finally {
    process.chdir(before)
  }
}

test("cr-dt-012 l18-setup-secret-input: dt setup --input SECRET=v exits 2 with no terminal, and writes nothing", () => {
  const fx = fixture()
  const r = run(fx, ["setup", "syn", "--input", `token=${SENTINEL}`])
  assert.equal(r.code, 2, r.out)
  assert.match(
    r.out,
    /SYN_TOKEN is a secret — a secret is never given --input; set it with dt env set SYN_TOKEN in a terminal, or on the module page/
  )
  assert.doesNotMatch(r.out, new RegExp(SENTINEL))
  assert.ok(!fs.existsSync(path.join(fx.root, ".env")), "nothing written")
})

test(
  "cr-dt-012 l18-setup-secret-input: in a real terminal, dt setup --input SECRET=v exits 2 and writes nothing",
  { skip: !PTY_AVAILABLE },
  () => {
    const fx = fixture()
    const r = ptyRun([process.execPath, BIN, "setup", "syn", "--input", `token=${SENTINEL}`], {
      cwd: fx.root,
      env: cliEnv(fx.home),
    })
    assert.equal(r.code, 2, r.screen + r.stderr)
    assert.match(r.screen, /SYN_TOKEN is a secret — a secret is never given --input/)
    assert.doesNotMatch(r.screen, /The synthetic token/, "nothing was asked")
    assert.ok(!fs.existsSync(path.join(fx.root, ".env")), "nothing written")
  }
)

test(
  "cr-dt-012 l18-setup-secret-input: in a real terminal, dt setup asks for a secret and the terminal draws none of it",
  { skip: !PTY_AVAILABLE },
  () => {
    const fx = fixture()
    const r = ptyRun([process.execPath, BIN, "setup", "syn"], {
      cwd: fx.root,
      env: cliEnv(fx.home),
      replies: [["The synthetic token \\(hidden", SENTINEL]],
    })
    assert.equal(r.code, 0, r.screen + r.stderr)
    assert.match(r.screen, /The synthetic token \(hidden/)
    assert.doesNotMatch(r.screen, new RegExp(SENTINEL), "the terminal never drew the secret")
    assert.match(fs.readFileSync(path.join(fx.root, ".env"), "utf8"), new RegExp(`^SYN_TOKEN=${SENTINEL}$`, "m"))
  }
)

test("cr-dt-012 l18-setup-secret-input: dt setup --input SECRET=v exits 2 in a terminal too, before any prompt", async () => {
  const fx = fixture()
  const { keyboard, screen } = fakeTty()
  const io = ttyIO({ input: keyboard, output: screen })
  try {
    const code = await inside(fx.root, () => setupCommand(["syn", "--input", `token=${SENTINEL}`], { io }))
    assert.equal(code, 2)
  } finally {
    io.close()
  }
  assert.doesNotMatch(screen.text, /The synthetic token/, "nothing was asked")
  assert.doesNotMatch(screen.text, new RegExp(SENTINEL))
  assert.ok(!fs.existsSync(path.join(fx.root, ".env")), "nothing written")
})

test("cr-dt-012 l18-setup-secret-input: in a terminal, dt setup asks for a secret with the muted prompt — nothing typed is drawn", async () => {
  const fx = fixture()
  const { keyboard, screen } = fakeTty()
  const io = ttyIO({ input: keyboard, output: screen })
  let code: number
  try {
    const running = inside(fx.root, () => setupCommand(["syn"], { io }))
    await screen.shows(/The synthetic token/)
    keyboard.write(`${SENTINEL}\r`)
    code = await running
  } finally {
    io.close()
  }
  assert.equal(code, 0)
  assert.doesNotMatch(screen.text, new RegExp(SENTINEL), "not one keystroke of the secret was drawn")
  assert.match(fs.readFileSync(path.join(fx.root, ".env"), "utf8"), new RegExp(`^SYN_TOKEN=${SENTINEL}$`, "m"))
})

test("cr-dt-012 l18-setup-secret-input: in a terminal, dt install's setup step asks for a secret with the muted prompt", async () => {
  const fx = fixture()
  const ws = await openWorkspace(fx.root)
  const { keyboard, screen } = fakeTty()
  const io = ttyIO({ input: keyboard, output: screen })
  let result: Awaited<ReturnType<typeof setupAndCommit>>
  try {
    const running = setupAndCommit(ws, ws, ["@synthetic/layers"], { tty: true, noInput: false, io, noCommit: true })
    await screen.shows(/The synthetic token/)
    keyboard.write(`${SENTINEL}\r`)
    result = await running
  } finally {
    io.close()
  }
  assert.equal(result.code, 0)
  assert.doesNotMatch(screen.text, new RegExp(SENTINEL))
  assert.match(fs.readFileSync(path.join(fx.root, ".env"), "utf8"), new RegExp(`^SYN_TOKEN=${SENTINEL}$`, "m"))
})

test("cr-dt-012 l18-setup-secret-input: /setup:run's shipped body says a secret is never given --input", () => {
  const body = fs.readFileSync(path.join(ENGINE_ROOT, "commands", "setup", "run.command.md"), "utf8")
  assert.ok(
    body.includes(
      "a secret item is never given --input; the person sets it with dt env set in a terminal, or on the module page"
    ),
    body
  )
})

test("cr-dt-012 l18-setup-secret-input: a missing secret item's next names dt env set, never a refused --input", () => {
  const fx = envFixture()
  const token = JSON.parse(run(fx, ["get", "env-setup-items/layers/layers-token", "--json"]).stdout)
  assert.equal(token.state, "missing")
  assert.equal(token.next, "dt env set LAYERS_TOKEN")
  const key = JSON.parse(run(fx, ["get", "env-setup-items/layers/layers-key", "--json"]).stdout)
  assert.match(key.next, /--input LAYERS_KEY=<value>$/, "an ordinary key keeps its --input")
})

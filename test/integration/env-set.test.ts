// cr-dt-012 Task 8: dt env set, add and unset — the target rule, the terminal and the pipe, a secret never
// on a command line, the reach of a change to the user file, and nothing printed of a value. A terminal is
// the fake one the prompt's injection seam takes. Invented names and values throughout.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { envFixture, freshHome, inside, linkedWorktree, run, writeUserFile, LAYERS_ITEMS } from "./cr-dt-012-lib.ts"
import type { EnvFixture } from "./cr-dt-012-lib.ts"
import { fakeTty } from "../helpers/fakeTty.ts"
import { ttyIO } from "../../src/setup/ttyIO.ts"
import { envCommand } from "../../src/commands/envCommand.ts"

const ITEMS = {
  ...LAYERS_ITEMS,
  "files-folder": { name: "Files folder", kind: "path", env: "FILES_FOLDER", input: "path" },
  "layers-ws": { name: "Layers workspace key", kind: "env-var", env: "LAYERS_WS", scope: "workspace" },
}
const ROWS = (scope?: string) => ({
  layersPkg: {
    env: [{ name: "LAYERS_ROWS", description: "synthetic rows", input: "rows", ...(scope ? { scope } : {}) }],
  },
})

type Row = { key: string; module: string; state: string; source: string | null; hides: string[]; rows?: number }
const rowOf = (fx: { root: string; home: string }, key: string, home?: string): Row => {
  const r = run(fx, ["env", "--json"], home ? { home } : {})
  assert.equal(r.code, 0, r.out)
  return (JSON.parse(r.stdout).rows as Row[]).find(x => x.key === key) as Row
}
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

/** `dt env <args>` in-process, in `fx`, at a fake terminal: `type` answers the prompt once it shows `when`. */
async function atTerminal(fx: EnvFixture, args: string[], when?: RegExp, type?: string) {
  const { keyboard, screen } = fakeTty()
  const io = ttyIO({ input: keyboard, output: screen })
  try {
    const running = inside(fx.root, fx.home, () => envCommand(args, { io }))
    if (when) {
      await screen.shows(when)
      keyboard.write(`${type}\r`)
    }
    return { code: await running, screen: screen.text }
  } finally {
    io.close()
  }
}

test("cr-dt-012 l01-set-once-read-everywhere: dt env set in one workspace is read with source user by another workspace and a worktree", async () => {
  const a = envFixture({ items: ITEMS, dotenv: "LAYERS_KEY=a-synthetic\n" })
  const b = envFixture({ items: ITEMS })
  const wt = linkedWorktree(a)
  const folder = fs.mkdtempSync(path.join(freshHome(), "files-"))
  const t = await atTerminal(
    a,
    ["set", "FILES_FOLDER"],
    /FILES_FOLDER \(path, required; layers\) → the user file/,
    folder
  )
  assert.equal(t.code, 0, t.screen)
  for (const where of [b, wt]) {
    const row = rowOf(where, "FILES_FOLDER", a.home)
    assert.notEqual(row.state, "missing", JSON.stringify(row))
    assert.equal(row.source, "user")
    const doctor = run(where, ["doctor"], { home: a.home })
    const line = doctor.out.split("\n").find(l => l.includes("Files folder"))
    assert.ok(line, doctor.out)
    assert.doesNotMatch(line, /missing|unset/, line)
    assert.match(line, /source user$/, line)
  }
  assert.equal(fs.statSync(a.userFile).mode & 0o777, 0o600)
  assert.match(userOf(a), /^FILES_FOLDER=/m)
  assert.doesNotMatch(dotenvOf(a), /FILES_FOLDER/)
  assert.doesNotMatch(dotenvOf(b), /FILES_FOLDER/)
})

test("cr-dt-012 l06-secret-refusals-and-hidden-prompt: a secret with no terminal exits 3, on the command line exits 2, and typed is never drawn", async () => {
  const fx = envFixture()
  const none = run(fx, ["env", "set", "LAYERS_TOKEN"])
  assert.equal(none.code, 3, none.out)
  assert.match(none.out, /dt env set LAYERS_TOKEN in a terminal/)
  assert.match(none.out, /Modules › layers › Environment/)
  const argv = run(fx, ["env", "set", "LAYERS_TOKEN=S3KRET-l06"])
  assert.equal(argv.code, 2, argv.out)
  assert.doesNotMatch(argv.out, /S3KRET/)
  const tty = await atTerminal(fx, ["set", "LAYERS_TOKEN=S3KRET-l06"])
  assert.equal(tty.code, 2)
  assert.ok(!fs.existsSync(fx.userFile) && !fs.existsSync(path.join(fx.root, ".env")), "nothing written")
  const typed = await atTerminal(
    fx,
    ["set", "LAYERS_TOKEN"],
    /LAYERS_TOKEN \(secret, required; layers\) → the user file \(hidden/,
    "S3KRET-typed"
  )
  assert.equal(typed.code, 0, typed.screen)
  assert.doesNotMatch(typed.screen, /S3KRET/, "not one keystroke drawn")
  assert.match(userOf(fx), /^LAYERS_TOKEN=S3KRET-typed$/m)
})

test("cr-dt-012 l07-stdin-secret: a secret piped with --stdin is written with no prompt, naming the file and the state", () => {
  const fx = envFixture()
  const r = run(fx, ["env", "set", "LAYERS_TOKEN", "--stdin"], { input: "S3KRET-piped\n" })
  assert.equal(r.code, 0, r.out)
  assert.match(userOf(fx), /^LAYERS_TOKEN=S3KRET-piped$/m)
  assert.match(r.out, /LAYERS_TOKEN written to the user file · ready/)
  assert.doesNotMatch(r.out, /hidden|→ the user file:/, "no prompt drawn")
})

test("cr-dt-012 p-stdin-output-names-file-state-reach: the output names the file, the state and the reach, and no value, length or hash", () => {
  const fx = envFixture()
  const secret = "S3KRET-reach-0123456789"
  const r = run(fx, ["env", "set", "LAYERS_TOKEN", "--stdin"], { input: `${secret}\n` })
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /the user file/)
  assert.match(r.out, /· ready/)
  assert.match(r.out, /other workspaces without their own value now read this/)
  assert.doesNotMatch(r.out, /S3KRET/)
  assert.doesNotMatch(r.out, new RegExp(`\\b${secret.length}\\b`), "no length")
  assert.doesNotMatch(r.out, /[0-9a-f]{32,}|sha256/, "no hash")
})

test("cr-dt-012 l12-target-rule-and-scope: with no flag a key no file holds goes to the user file, a scope: workspace key to .env; the file is named first", async () => {
  const fx = envFixture({ items: ITEMS })
  const user = await atTerminal(
    fx,
    ["set", "LAYERS_KEY"],
    /LAYERS_KEY \(string, required; layers\) → the user file: $/,
    "to-user-synthetic"
  )
  assert.equal(user.code, 0, user.screen)
  assert.ok(user.screen.indexOf("→ the user file") < user.screen.indexOf("✔"), "named before the write")
  assert.match(userOf(fx), /^LAYERS_KEY=to-user-synthetic$/m)
  const ws = await atTerminal(
    fx,
    ["set", "LAYERS_WS"],
    /LAYERS_WS \(string, required; layers\) → this workspace's \.env: $/,
    "to-ws-synthetic"
  )
  assert.equal(ws.code, 0, ws.screen)
  assert.match(dotenvOf(fx), /^LAYERS_WS=to-ws-synthetic$/m)
  assert.doesNotMatch(userOf(fx), /LAYERS_WS/)
})

test("cr-dt-012 l15-unset-falls-through: unset removes the key from its file, and the row shows the next layer's source, or missing", () => {
  const fx = envFixture({ dotenv: "LAYERS_KEY=w-synthetic\n" })
  writeUserFile(fx.home, "LAYERS_KEY=u-synthetic\n")
  assert.equal(rowOf(fx, "LAYERS_KEY").source, "workspace")
  const first = run(fx, ["env", "unset", "LAYERS_KEY"])
  assert.equal(first.code, 0, first.out)
  assert.doesNotMatch(dotenvOf(fx), /LAYERS_KEY/)
  assert.deepEqual([rowOf(fx, "LAYERS_KEY").source, rowOf(fx, "LAYERS_KEY").state], ["user", "ready"])
  const second = run(fx, ["env", "unset", "LAYERS_KEY"])
  assert.equal(second.code, 0, second.out)
  assert.match(second.out, /other workspaces without their own value now read it missing/)
  assert.deepEqual([rowOf(fx, "LAYERS_KEY").source, rowOf(fx, "LAYERS_KEY").state], [null, "missing"])
  const shell = run(fx, ["env", "unset", "LAYERS_KEY"], { env: { LAYERS_KEY: "from-shell" } })
  assert.equal(shell.code, 1, shell.out)
  assert.match(shell.out, /unset it in your shell/)
})

test("cr-dt-012 p-rows-key-append: a rows key holding three rows gains one by dt env add, and dt env shows 4 rows and no row", () => {
  const fx = envFixture(ROWS())
  writeUserFile(fx.home, `LAYERS_ROWS="row-one | a\nrow-two | b\nrow-three | c"\n`)
  assert.equal(rowOf(fx, "LAYERS_ROWS").rows, 3)
  const set = run(fx, ["env", "set", "LAYERS_ROWS=whole"])
  assert.equal(set.code, 2, set.out)
  assert.match(set.out, /dt env add LAYERS_ROWS/)
  const r = run(fx, ["env", "add", "LAYERS_ROWS", "row-four | d"])
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /1 row added to the user file · 4 rows/)
  assert.match(userOf(fx), /row-one \| a\nrow-two \| b\nrow-three \| c\nrow-four \| d/)
  assert.equal(rowOf(fx, "LAYERS_ROWS").rows, 4)
  const text = run(fx, ["env"])
  assert.match(text.stdout, /LAYERS_ROWS\s+required\s+set · 4 rows\s+user/)
  assert.doesNotMatch(text.stdout, /row-one|row-four/)
  const gone = run(fx, ["env", "unset", "LAYERS_ROWS"])
  assert.match(gone.out, /4 rows removed/)
})

test("cr-dt-012 p-env-add-scope-workspace: dt env add on a scope: workspace rows key held in the user file appends to this workspace's .env", () => {
  const fx = envFixture(ROWS("workspace"))
  const held = `LAYERS_ROWS="row-one | a\nrow-two | b"\n`
  writeUserFile(fx.home, held)
  const r = run(fx, ["env", "add", "LAYERS_ROWS", "--stdin"], { input: "row-new | z\n" })
  assert.equal(r.code, 0, r.out)
  assert.match(dotenvOf(fx), /^LAYERS_ROWS=row-new \| z$|^LAYERS_ROWS="row-new \| z"$/m)
  assert.equal(userOf(fx), held, "the user file is unchanged")
})

test("cr-dt-012 p-dictated-write-no-terminal: with no terminal, set KEY=VALUE of a non-secret key writes and prints file and state; --json shows no value", () => {
  const fx = envFixture()
  const r = run(fx, ["env", "set", "LAYERS_KEY=dictated-synthetic"])
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /LAYERS_KEY written to the user file · ready/)
  assert.match(userOf(fx), /^LAYERS_KEY=dictated-synthetic$/m)
  const j = run(fx, ["env", "--json"])
  assert.doesNotMatch(j.stdout, /dictated/)
  const row = rowOf(fx, "LAYERS_KEY")
  assert.deepEqual([row.state, row.source], ["ready", "user"])
  const json = run(fx, ["env", "set", "LAYERS_KEY=again-synthetic", "--json"])
  assert.deepEqual(JSON.parse(json.stdout), { key: "LAYERS_KEY", layer: "user", state: "ready", source: "user" })
  const none = run(fx, ["env", "set", "LAYERS_KEY"])
  assert.equal(none.code, 3, none.out)
  assert.match(none.out, /a person types it — dt env set LAYERS_KEY=<value>, or dt env set LAYERS_KEY in a terminal/)
  const both = run(fx, ["env", "set", "LAYERS_KEY=x", "--user", "--workspace"])
  assert.equal(both.code, 2, both.out)
  // after the verb a bare --workspace is the layer; -w before it still names the workspace
  const other = run(fx, ["-w", fx.root, "env", "set", "LAYERS_KEY=w-synthetic", "--workspace"], { cwd: fx.home })
  assert.equal(other.code, 0, other.out)
  assert.match(dotenvOf(fx), /^LAYERS_KEY=w-synthetic$/m)
  const stray = run(fx, ["env", "set", "LAYERS_KEY=x", "--workspace", "../elsewhere"])
  assert.equal(stray.code, 2, stray.out)
  assert.match(stray.out, /dt -w <path> env set/)
})

test("cr-dt-012 p-storage-key-compile-hint: set, unset and move on a key a storage path names end with dt compile picks it up", () => {
  const store = fs.mkdtempSync(path.join(freshHome(), "store-"))
  const fx = envFixture({
    pkg: { vars: ["LAYERS_STORE"] },
    collections: {
      jots: {
        description: "A synthetic note kept on this machine.",
        ids: { from: "{{ name | slug }}" },
        storage: { path: "${env:LAYERS_STORE}/jots", suffix: "jot" },
        fields: { name: { type: "string", required: true } },
      },
    },
  })
  const set = run(fx, ["env", "set", `LAYERS_STORE=${store}`, "--workspace"])
  assert.equal(set.code, 0, set.out)
  assert.match(set.out, /dt compile picks it up/)
  const move = run(fx, ["env", "move", "LAYERS_STORE", "--to", "user"])
  assert.equal(move.code, 0, move.out)
  assert.match(move.out, /dt compile picks it up/)
  const unset = run(fx, ["env", "unset", "LAYERS_STORE"])
  assert.equal(unset.code, 0, unset.out)
  assert.match(unset.out, /dt compile picks it up/)
  const plain = run(fx, ["env", "set", "LAYERS_KEY=plain-synthetic"])
  assert.doesNotMatch(plain.out, /dt compile/)
})

test("cr-dt-012 p-unset-falls-to-default: after dt env unset, an optional item with a default reads ready from default, a required one missing", () => {
  const fx = envFixture({
    items: {
      ...LAYERS_ITEMS,
      "layers-req": { name: "Layers required", kind: "env-var", env: "LAYERS_REQ", default: "fallback" },
    },
  })
  writeUserFile(fx.home, "LAYERS_LANG=fr\nLAYERS_REQ=held-synthetic\n")
  assert.equal(rowOf(fx, "LAYERS_LANG").source, "user")
  for (const key of ["LAYERS_LANG", "LAYERS_REQ"]) assert.equal(run(fx, ["env", "unset", key]).code, 0)
  assert.deepEqual([rowOf(fx, "LAYERS_LANG").state, rowOf(fx, "LAYERS_LANG").source], ["ready", "default"])
  assert.deepEqual([rowOf(fx, "LAYERS_REQ").state, rowOf(fx, "LAYERS_REQ").source], ["missing", null])
})

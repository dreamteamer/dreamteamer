// cr-dt-012 Task 6: the muted prompt draws nothing per keystroke, and echo comes back on every way out — a
// typed Ctrl-C, and a SIGINT sent to the process — with nothing returned, so nothing is written.
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { ttyIO } from "../../src/setup/ttyIO.ts"
import { fakeTty } from "../helpers/fakeTty.ts"
import type { SetupInput } from "../../src/types.ts"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const TOKEN: SetupInput = {
  id: "token",
  kind: "string",
  env: "SYN_TOKEN",
  required: true,
  title: "token",
  prompt: "The token",
}
const LABEL: SetupInput = {
  id: "label",
  kind: "string",
  env: "SYN_LABEL",
  required: true,
  title: "label",
  prompt: "A label",
}

test("cr-dt-012 p-ctrl-c-restores-echo: Ctrl-C typed at the muted prompt returns nothing, draws nothing, and echo comes back", async () => {
  const { keyboard, screen } = fakeTty()
  const io = ttyIO({ input: keyboard, output: screen })
  try {
    const answer = io.prompt(TOKEN, undefined, { muted: true })
    await screen.shows(/The token/)
    keyboard.write("S3KRET-ctrlc")
    keyboard.write("\x03")
    assert.equal(await answer, null, "Ctrl-C answers nothing")
    assert.doesNotMatch(screen.text, /S3KRET|\*{3}/, "not one keystroke was drawn, not even a mask")
    // echo is back: the next, ordinary prompt draws what is typed, and the half-typed secret is gone
    const next = io.prompt(LABEL, undefined)
    await screen.shows(/A label/)
    keyboard.write("visible-label\r")
    assert.equal(await next, "visible-label")
    assert.match(screen.text, /visible-label/)
  } finally {
    io.close()
  }
  assert.equal(keyboard.raw.at(-1), false, "the terminal is left out of raw mode")
})

test("cr-dt-012 p-ctrl-c-restores-echo: a SIGINT sent to the process at the muted prompt returns nothing and leaves the terminal as it was", () => {
  const ttyUrl = pathToFileURL(path.join(HERE, "..", "..", "src", "setup", "ttyIO.ts")).href
  const fakeUrl = pathToFileURL(path.join(HERE, "..", "helpers", "fakeTty.ts")).href
  const script = `
    import { ttyIO } from ${JSON.stringify(ttyUrl)}
    import { fakeTty } from ${JSON.stringify(fakeUrl)}
    // a real stdin holds the event loop open while it waits; the fake keyboard does not, so a timer does
    const hold = setInterval(() => {}, 1000)
    const { keyboard, screen } = fakeTty()
    const io = ttyIO({ input: keyboard, output: screen })
    const answer = io.prompt({ id: "token", kind: "string", required: true, title: "token", prompt: "The token" }, undefined, { muted: true })
    await screen.shows(/The token/)
    keyboard.write("S3KRET-signal")
    await new Promise(r => setTimeout(r, 50))
    process.kill(process.pid, "SIGINT")
    const got = await answer
    const rawDuring = keyboard.isRaw
    io.close()
    clearInterval(hold)
    console.log(JSON.stringify({ got, rawAfterClose: keyboard.raw.at(-1), drawn: screen.text, rawDuring }))
  `
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 30_000 })
  assert.equal(r.status, 0, `the process survived the signal: ${r.stderr}`)
  const out = JSON.parse(r.stdout.trim().split("\n").at(-1) as string)
  assert.equal(out.got, null, "the signal answers nothing")
  assert.equal(out.rawDuring, false, "the signal itself took the terminal out of raw mode")
  assert.equal(out.rawAfterClose, false)
  assert.doesNotMatch(out.drawn, /S3KRET/)
})

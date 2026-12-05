import readline from "node:readline/promises"
import { Writable } from "node:stream"
import type { SetupIO } from "./types.ts"

type Keyboard = NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?: (on: boolean) => unknown }
type Screen = NodeJS.WritableStream & { isTTY?: boolean; columns?: number; rows?: number }

/**
 * The terminal's prompt and y/n, on one readline — `dt setup` and `dt install` share it. The streams are
 * the process's own unless a test hands in a fake terminal. What is typed is echoed through a gate that a
 * muted prompt closes (cr-dt-012, ENV D8): nothing is drawn per keystroke, not even a mask.
 */
export function ttyIO({
  input = process.stdin,
  output = process.stdout,
}: { input?: Keyboard; output?: Screen } = {}): SetupIO & { close: () => void; say: (line: string) => void } {
  let muted = false
  const echo = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) output.write(chunk)
      cb()
    },
  }) as Writable & { isTTY?: boolean; columns?: number; rows?: number }
  echo.isTTY = output.isTTY
  Object.defineProperty(echo, "columns", { get: () => output.columns })
  Object.defineProperty(echo, "rows", { get: () => output.rows })
  const resize = () => echo.emit("resize")
  output.on?.("resize", resize)
  // no history (cr-dt-012 cr1): an answer typed at the muted prompt is never kept, so the up arrow at a
  // later prompt or consent question cannot draw it back on screen, or submit it as that answer
  const rl = readline.createInterface({ input, output: echo, terminal: !!output.isTTY, historySize: 0 })
  // whatever ends the process, the terminal is not left in raw mode with its echo off
  const restore = () => {
    if (input.isTTY) input.setRawMode?.(false)
  }
  process.on("exit", restore)
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    muted = false
    rl.close()
    restore()
    output.off?.("resize", resize)
    process.off("exit", restore)
  }
  const hidden = async (text: string): Promise<string | null> => {
    output.write(text)
    muted = true
    const stop = new AbortController()
    // a Ctrl-C typed in raw mode reaches readline as a key; a SIGINT sent to the process is a signal: both
    // answer nothing, and the signal also ends the session so the terminal is handed back as it was
    const typed = () => stop.abort()
    const signal = () => {
      stop.abort()
      close()
    }
    rl.on("SIGINT", typed)
    process.on("SIGINT", signal)
    try {
      const answer = await rl.question("", { signal: stop.signal })
      return answer.trim() === "" ? null : answer
    } catch {
      return null
    } finally {
      // a half-typed secret is cleared from readline's line, still muted, so the next prompt never sees it
      if (!closed) {
        rl.write(null, { ctrl: true, name: "e" })
        rl.write(null, { ctrl: true, name: "u" })
      }
      muted = false
      rl.off("SIGINT", typed)
      process.off("SIGINT", signal)
      output.write("\n")
    }
  }
  /** a line for the person at this terminal: a result a prompt led to lands where the prompt was */
  const say = (line: string): void => void output.write(`${line}\n`)
  return { prompt: ttyPrompt(rl, hidden), ask: ttyAsk(rl), close, say }
}

/** an EOF (Ctrl-D) at a prompt is no answer — the input stays missing (exit 3), the action declined — never a crash */
const question = async (rl: readline.Interface, text: string): Promise<string> => {
  try {
    return (await rl.question(text)).trim()
  } catch {
    return ""
  }
}

/**
 * The value prompt. Muted (a secret): no default is shown, nothing typed is drawn, and Ctrl-C or an empty
 * answer returns null — nothing is written. Plain: the label alone, which already names the target.
 */
const ttyPrompt =
  (rl: readline.Interface, hidden: (text: string) => Promise<string | null>): SetupIO["prompt"] =>
  async (input, def, { muted = false, plain = false } = {}) => {
    const label = input.prompt ?? input.title ?? input.id
    if (muted) return hidden(`${label} (hidden, enter to skip): `)
    if (plain) return (await question(rl, `${label}: `)) || def
    const hint = def !== undefined ? ` [${def}]` : input.required ? " (required)" : " (enter to skip)"
    const answer = await question(rl, `${label}${hint}: `)
    return answer === "" ? def : answer
  }

const ttyAsk =
  (rl: readline.Interface): SetupIO["ask"] =>
  async (action, kinds) => {
    // an item's download facts come first, above the preview of what the action does
    const lines = [
      ...(action.download ? [downloadLine(action.download)] : []),
      ...(action.effects ?? []).map(e => `${e.kind}: ${e.detail}`),
    ]
    const answer = (
      await question(rl, `${action.title} — ${kinds.join(", ")}\n    ${lines.join("\n    ")}\n  run it? [y/N] `)
    ).toLowerCase()
    return answer === "y" || answer === "yes"
  }

/** An item's download block on one line: where from, how big, under which licence, pinned how. */
export const downloadLine = (d: Record<string, unknown>): string =>
  [
    `download from ${d.source}`,
    `size ${d.size}`,
    `licence ${d.licence}`,
    ...(d.revision !== undefined ? [`revision ${d.revision}`] : []),
    ...(d.checksum !== undefined ? [`checksum ${d.checksum}`] : []),
  ].join(" · ")

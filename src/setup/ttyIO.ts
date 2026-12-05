import readline from "node:readline/promises"
import type { SetupIO } from "./types.ts"

/** The terminal's prompt and y/n, on one readline — `dt setup` and `dt install` share it. */
export function ttyIO(): SetupIO & { close: () => void } {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  return { prompt: ttyPrompt(rl), ask: ttyAsk(rl), close: () => rl.close() }
}

/** an EOF (Ctrl-D) at a prompt is no answer — the input stays missing (exit 3), the action declined — never a crash */
const question = async (rl: readline.Interface, text: string): Promise<string> => {
  try {
    return (await rl.question(text)).trim()
  } catch {
    return ""
  }
}

const ttyPrompt =
  (rl: readline.Interface): SetupIO["prompt"] =>
  async (input, def) => {
    const hint = def !== undefined ? ` [${def}]` : input.required ? " (required)" : " (enter to skip)"
    const answer = await question(rl, `${input.prompt ?? input.title ?? input.id}${hint}: `)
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

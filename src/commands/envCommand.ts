import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Workspace } from "../types.ts"
import { ENV_DISPLAY } from "../workspace/layeredEnv.ts"
import { readItems } from "../setup/items/assemble.ts"
import { EnvRefusal, moveEnv, setEnv, targetLayer, unsetEnv } from "../setup/lib/env-write.ts"
import type { EnvLayer, EnvWriteResult } from "../setup/lib/env-write.ts"
import { envDeclarations, isSecret } from "../setup/lib/secretKeys.ts"
import type { EnvDecl } from "../setup/lib/secretKeys.ts"
import { ttyIO } from "../setup/ttyIO.ts"
import { EXIT } from "../lib/consts.ts"
import { openWorkspace } from "../openWorkspace.ts"
import { envStatus, WORKSPACE_BLOCK } from "../setup/items/envStatus.ts"
import { USAGE } from "../usage.ts"
import type { EnvRow, EnvStatus } from "../setup/items/envStatus.ts"

/** `~` for the home folder: the user file's place, the engine's constant, never a key's value. */
const tilde = (p: string): string => {
  const home = os.homedir()
  return p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p
}

const short = (m: string): string => m.replace(/^@[^/]+\//, "")

const sourceText = (r: EnvRow): string =>
  r.source === null ? "—" : `${r.source}${r.hides.length ? ` (hides ${r.hides.join(", ")})` : ""}`

const stateText = (r: EnvRow): string => (r.rows !== undefined ? `${r.state} · ${r.rows} rows` : r.state)

/**
 * The listing (ENV D7): a block per module, each key with needed, state and source; never a value.
 * `modulesOf` gives an env record's `modules` by its ref, so a block none of whose keys its own records
 * declare reads "(package.json keys)".
 */
export function renderEnv(st: EnvStatus, modulesOf: (item: string) => string[] = () => []): string[] {
  const lines = [`user file: ${tilde(st.userFile)}`, ""]
  const keyW = Math.max(0, ...st.rows.map(r => r.key.length))
  const stateW = Math.max(0, ...st.rows.map(r => stateText(r).length))
  const missing = [...new Set(st.rows.filter(r => r.state === "missing").map(r => r.key))]
  for (const m of [...new Set(st.rows.map(r => r.module))]) {
    const rows = st.rows.filter(r => r.module === m)
    const name = m === WORKSPACE_BLOCK ? m : short(m)
    const gone = rows.filter(r => r.state === "missing").length
    const notes = [
      // a module none of whose keys its own items declare
      ...(m !== WORKSPACE_BLOCK && !rows.some(r => r.item && modulesOf(r.item).includes(m))
        ? ["(package.json keys)"]
        : []),
      ...(gone ? [`${gone} missing`] : []),
    ]
    lines.push(notes.length ? `${name}   ${notes.join("   ")}` : name)
    for (const r of rows)
      lines.push(
        `  ${r.key.padEnd(keyW)}  ${r.needed.padEnd(8)}  ${stateText(r).padEnd(stateW)}  ${sourceText(r)}${r.also.length ? `   also: ${r.also.map(short).join(", ")}` : ""}`.trimEnd()
      )
  }
  lines.push(missing.length ? `${missing.length} missing · next: dt env set ${missing[0]}` : "nothing missing")
  // the verb and the collection share a word (ENV D28): each names the other
  lines.push("requirements: dt list env")
  return lines
}

const VERBS = new Set(["set", "add", "unset", "move"])

/** The flags each form of `dt env` reads; any other is refused by name (cr-dt-012 cr1), never dropped. */
const READS: Record<string, string[]> = {
  "": ["json"],
  set: ["json", "user", "workspace", "stdin"],
  add: ["json", "user", "workspace", "stdin"],
  unset: ["json", "user", "workspace"],
  move: ["json", "to"],
}

/** The first flag `verb` does not read, or null. */
const unreadFlag = (verb: string, args: string[]): string | null =>
  args
    .filter(a => a.startsWith("--"))
    .map(a => a.slice(2).split("=")[0])
    .find(f => !READS[verb].includes(f)) ?? null
const ENV_KEY = /^[A-Z][A-Z0-9_]*$/

type Term = ReturnType<typeof ttyIO>

/** What the terminal says about a key before asking: its shape, whether it is needed, its module. */
function describeKey(ws: Workspace, key: string, decls: EnvDecl[]) {
  const item = readItems(ws).find(
    i => i.fields.env === key && (i.fields.kind === "env-var" || i.fields.kind === "path")
  )
  const module = item?.modules[0] ?? decls.find(d => d.module)?.module ?? WORKSPACE_BLOCK
  const input = decls.find(d => d.input)?.input ?? "string"
  const secret = isSecret(key, decls)
  return {
    module: short(module === "the workspace" ? WORKSPACE_BLOCK : module),
    shape: secret ? "secret" : input,
    needed: item?.fields.needed === "optional" ? "optional" : "required",
    secret,
    rows: decls.some(d => d.input === "rows"),
  }
}

const pageOf = (module: string): string => `Modules › ${module} › Environment`

/** The one line a write ends with: the file, the state, the reach, the shell's shadow, the recompile. */
function written(r: EnvWriteResult, head: string): string {
  return [
    head,
    r.state,
    ...(r.reach ? [r.reach] : []),
    ...(r.source === "shell" ? ["the shell's export still wins in this terminal"] : []),
    ...(r.recompile ? ["dt compile picks it up"] : []),
  ].join(" · ")
}

const asJson = (r: EnvWriteResult) => ({ key: r.key, layer: r.layer, state: r.state, source: r.source })

/** One row per line from the pipe (`add --stdin`); blank lines are no row. */
const stdinLines = (text: string = fs.readFileSync(0, "utf8")): string[] => text.split(/\r?\n/).filter(l => l !== "")

/**
 * The one line `set --stdin` reads: its trailing line breaks dropped, nothing else. A value of more than
 * one line is refused by rule (exit 1, as a value with characters the writer does not write) and nothing
 * is written — never its first line kept and the rest dropped.
 */
function stdinValue(key: string): string[] {
  const text = fs.readFileSync(0, "utf8").replace(/(\r?\n)+$/, "")
  if (/[\r\n]/.test(text))
    throw new EnvRefusal(
      "multi-line",
      `${key}: the value piped holds more than one line — ${key} takes one line; a rows key takes dt env add; nothing written`
    )
  return text === "" ? [] : [text]
}

/**
 * `dt env set KEY[=VALUE] | add KEY [ROW] | unset KEY | move KEY… --to user|workspace` (ENV D5–D9, D16,
 * D22). The target: `--user` or `--workspace`, else `scope: workspace`, else the highest file holding the
 * key, else the user file. A secret is never on a command line: typed at the muted prompt in a terminal,
 * or piped with `--stdin`. Exit 0 done · 1 refused by a rule · 2 usage · 3 a person must type it.
 */
async function writeVerb(verb: string, args: string[], io: Term | null, stdinIsTerminal: boolean): Promise<number> {
  const flag = (f: string) => args.includes(`--${f}`)
  const json = flag("json"),
    stdin = flag("stdin")
  if (flag("user") && flag("workspace"))
    throw new EnvRefusal("both-flags", "--user and --workspace name two files — give one", 2)
  const layer: EnvLayer | undefined = flag("user") ? "user" : flag("workspace") ? "workspace" : undefined
  const toAt = args.findIndex(a => a === "--to" || a.startsWith("--to="))
  const to = toAt === -1 ? undefined : args[toAt].startsWith("--to=") ? args[toAt].slice(5) : args[toAt + 1]
  const words = args.filter((a, i) => !a.startsWith("--") && !(toAt !== -1 && i === toAt + 1))
  // after the verb a bare --workspace is this workspace's .env, before the key as after it (cr-dt-012 cr2): a
  // word after it that is no key and no KEY=VALUE is a path meant for the global flag (cr1)
  const wsAt = args.indexOf("--workspace")
  const next = wsAt === -1 ? undefined : args[wsAt + 1]
  if (next !== undefined && !next.startsWith("--") && !/^[A-Z][A-Z0-9_]*(=|$)/.test(next))
    throw new EnvRefusal(
      "usage",
      `--workspace after dt env ${verb} names this workspace's .env and takes no path — another workspace is named before the verb: dt -w <path> env ${verb} …${verb === "add" ? "; a row goes before --workspace" : ""}`,
      2
    )
  // --stdin reads a pipe; a terminal on stdin would block, or echo what is typed (cr-dt-012 cr1)
  if (stdin && stdinIsTerminal)
    throw new EnvRefusal(
      "usage",
      `--stdin reads a pipe; in a terminal run dt env ${verb} ${(words[0] ?? "KEY").split("=")[0]}`,
      2
    )
  const ws = await openWorkspace()
  const decls = envDeclarations(ws)
  const declsOf = (key: string): EnvDecl[] => {
    if (!ENV_KEY.test(key)) throw new EnvRefusal("key", `${key} is not an environment key`, 2)
    const d = decls.get(key) ?? []
    if (!d.length)
      throw new EnvRefusal(
        "undeclared",
        `${key} is declared by no installed module and not by this workspace — declare it in package.json's dreamteamer.vars, or install the module that reads it`
      )
    return d
  }
  const out = (line: string) => (io ? io.say(line) : console.log(line))

  if (verb === "move") {
    if (to !== "user" && to !== "workspace")
      throw new EnvRefusal("usage", "usage: dt env move KEY… --to user|workspace", 2)
    if (!words.length) throw new EnvRefusal("usage", "usage: dt env move KEY… --to user|workspace", 2)
    for (const k of words) declsOf(k)
    const results = moveEnv(ws, words, to)
    if (json) return (out(JSON.stringify(results.map(asJson))), EXIT.done)
    const one = results.length === 1
    const from = to === "user" ? ENV_DISPLAY.workspace : ENV_DISPLAY.user
    out(
      [
        `✔ ${results.length} key${one ? "" : "s"} moved from ${from} to ${ENV_DISPLAY[to]}`,
        to === "user"
          ? `other workspaces without their own value now read ${one ? "this" : "them"}`
          : `other workspaces without their own value now read ${one ? "it" : "them"} missing`,
        ...(results.some(r => r.recompile) ? ["dt compile picks it up"] : []),
      ].join(" · ")
    )
    if (to === "user")
      out(
        `  code outside the engine and its modules that opens .env itself will no longer find ${one ? "it" : "them"} there`
      )
    return EXIT.done
  }

  const [spec, ...rest] = words
  if (!spec)
    throw new EnvRefusal(
      "usage",
      `usage: dt env ${verb} KEY${verb === "add" ? " [ROW]" : verb === "set" ? "[=VALUE]" : ""}`,
      2
    )
  if (verb !== "add" && rest.length)
    throw new EnvRefusal(
      "usage",
      `dt env ${verb} takes one key — another workspace is named before the verb: dt -w <path> env ${verb} …`,
      2
    )
  const eq = spec.indexOf("=")
  const key = eq === -1 ? spec : spec.slice(0, eq)
  const d = declsOf(key)
  const k = describeKey(ws, key, d)

  if (verb === "unset") {
    const r = unsetEnv(ws, key, { layer })
    if (json) return (out(JSON.stringify(asJson(r))), EXIT.done)
    const where = ENV_DISPLAY[r.layer]
    if (!r.changed) return (out(`— ${key} is not in ${layer ? where : "either file"}; nothing changed`), EXIT.done)
    const removed =
      r.rows !== undefined ? `${key}: ${r.rows} rows removed from ${where}` : `${key} removed from ${where}`
    out(written(r, `✔ ${removed}`).replace(` · ${r.state}`, ` · now ${r.state}${r.source ? ` from ${r.source}` : ""}`))
    return EXIT.done
  }

  if (verb === "set" && k.rows)
    throw new EnvRefusal(
      "rows-key",
      `${key} is a rows key — dt env add ${key} [ROW] appends one row; it is never replaced whole`,
      2
    )
  if (verb === "add" && !k.rows) throw new EnvRefusal("usage", `${key} is not a rows key — dt env set ${key}`, 2)
  const given = verb === "set" ? (eq === -1 ? undefined : spec.slice(eq + 1)) : rest.length ? rest.join(" ") : undefined
  if (given !== undefined && k.secret)
    throw new EnvRefusal(
      "secret-on-command-line",
      `${key} is a secret — never on a command line; type it at dt env set ${key} in a terminal, pipe it with --stdin, or use ${pageOf(k.module)}`,
      2
    )
  if (given !== undefined && stdin)
    throw new EnvRefusal("usage", `give ${key}'s value on the command line or with --stdin, not both`, 2)
  const target = layer ?? targetLayer(ws, key, d)
  let values: string[]
  if (given !== undefined) values = [given]
  else if (stdin) values = verb === "set" ? stdinValue(key) : stdinLines()
  else if (io) {
    const label = `${key} (${k.shape}${k.rows ? "" : `, ${k.needed}`}; ${k.module}) → ${ENV_DISPLAY[target]}`
    const input = { id: key, kind: "string" as const, required: true, title: key, prompt: label }
    const answer = await io.prompt(input, undefined, { muted: k.secret, plain: true })
    values = typeof answer === "string" && answer.trim() !== "" ? [answer] : []
    if (!values.length) return (console.error(`— nothing written`), EXIT.needsInput)
  } else
    throw new EnvRefusal(
      "needs-terminal",
      k.secret
        ? `${key} is a secret: a person types it — dt env set ${key} in a terminal, or ${pageOf(k.module)} (a password manager can pipe it with --stdin)`
        : `a person types it — dt env ${verb} ${key}${verb === "set" ? "=<value>" : " <row>"}, or dt env ${verb} ${key} in a terminal, or ${pageOf(k.module)}`,
      3
    )
  if (!values.length)
    throw new EnvRefusal("needs-terminal", `no ${verb === "add" ? "row" : "value"} on stdin — nothing written`, 3)
  const r = setEnv(ws, key, values.join("\n"), { layer: target, append: verb === "add" })
  if (json) return (out(JSON.stringify(asJson(r))), EXIT.done)
  const where = ENV_DISPLAY[r.layer]
  if (verb === "add")
    out(
      written(r, `✔ ${values.length} row${values.length === 1 ? "" : "s"} added to ${where}`).replace(
        ` · ${r.state}`,
        ` · ${r.rows} rows`
      )
    )
  else out(written(r, r.changed ? `✔ ${key} written to ${where}` : `✔ ${key} already holds this value in ${where}`))
  return EXIT.done
}

/**
 * `dt env [<module>] [--json]` — every key each installed module needs, with whether it is required, its
 * state and the layer it is read from (shell, this workspace's .env, the user file, or an item's default).
 * Never a value. With `set`, `add`, `unset` or `move`, the one writer (`writeVerb`). Exit 0; 2 usage.
 */
export async function envCommand(args: string[], { io = null }: { io?: Term | null } = {}): Promise<number> {
  if (args.includes("--help") || args.includes("-h")) {
    // dt help's own block for the verb, which names the requirements' collection (ENV D28)
    const lines = USAGE.split("\n")
    const at = lines.findIndex(l => l.startsWith("  env "))
    const end = lines.findIndex((l, i) => i > at && /^ {2}\S/.test(l))
    console.log(lines.slice(at, end === -1 ? undefined : end).join("\n"))
    return EXIT.done
  }
  const json = args.includes("--json")
  const positional = args.filter(a => !a.startsWith("--"))
  const verb = positional[0] && VERBS.has(positional[0]) ? positional[0] : ""
  const unread = unreadFlag(verb, args)
  if (unread) {
    const reads = READS[verb].map(f => `--${f}`).join(", ")
    console.error(`✖ dt env${verb ? ` ${verb}` : ""} does not read --${unread} — it reads ${reads}`)
    return EXIT.usage
  }
  if (verb) {
    const rest = [...args]
    rest.splice(args.indexOf(verb), 1)
    // a test's fake terminal stands for the keyboard on stdin
    const stdinIsTerminal = io ? true : !!process.stdin.isTTY
    const tty = !!io || !!(process.stdin.isTTY && process.stdout.isTTY)
    const term = io ?? (tty && !rest.includes("--stdin") ? ttyIO() : null)
    try {
      return await writeVerb(verb, rest, term, stdinIsTerminal)
    } catch (e) {
      if (!(e instanceof EnvRefusal)) throw e
      console.error(`✖ ${e.message}`)
      return e.exit
    } finally {
      if (term && term !== io) term.close()
    }
  }
  if (positional.length > 1) {
    console.error("✖ usage: dt env [<module>] [--json] · dt env set|add|unset|move …")
    return EXIT.usage
  }
  const ws = await openWorkspace()
  const module = positional[0]
  const st = envStatus(ws, { module })
  if (module && !st.rows.length) {
    const all = [...new Set(envStatus(ws).rows.map(r => r.module))].map(m => (m === WORKSPACE_BLOCK ? m : short(m)))
    console.error(`✖ no module "${module}" needs an env key — modules that do: ${all.join(", ") || "(none)"}`)
    return EXIT.usage
  }
  if (json) console.log(JSON.stringify(st, null, 2))
  else {
    const modules = new Map(readItems(ws).map(i => [`env/${i.id}`, i.modules]))
    for (const line of renderEnv(st, item => modules.get(item) ?? [])) console.log(line)
  }
  return EXIT.done
}

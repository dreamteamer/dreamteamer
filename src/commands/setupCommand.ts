import path from "node:path"
import fs from "node:fs"
import { execFileSync } from "node:child_process"
import type { PackageJson, Workspace } from "../types.ts"
import { fillInputs } from "../setup/fillInputs.ts"
import { fold } from "../setup/fold.ts"
import { parseAllow } from "../setup/parseAllow.ts"
import { parseInputFlags } from "../setup/parseInputFlags.ts"
import { itemScope, type ItemScope } from "../setup/items/itemScope.ts"
import { runUnit } from "../setup/runUnit.ts"
import { SetupUsage, droppedKeys, receiptDir, skippedUnits, unitEnv } from "../setup/setup.ts"
import { EXIT } from "../lib/consts.ts"
import { ttyIO } from "../setup/ttyIO.ts"
import { secretNames } from "../setup/lib/secretKeys.ts"
import type { InputFlag, UnitResult } from "../setup/types.ts"
import { unitEnvFor } from "../setup/unitEnvFor.ts"
import { units } from "../setup/units.ts"
import * as api from "../api.ts"
import { openWorkspace } from "../openWorkspace.ts"

/** Record a skip (or clear one) in package.json → dreamteamer.setup.skipped, keeping the file's own indentation. */
function setSkipped(ws: Workspace, unitId: string, on: boolean): void {
  const file = path.join(ws.root, "package.json")
  const text = fs.readFileSync(file, "utf8")
  const indent = /^\t/m.test(text) ? "\t" : (/^( +)"/m.exec(text)?.[1] ?? "  ")
  const pkg = JSON.parse(text) as PackageJson
  const block = (pkg.dreamteamer ??= {})
  const list = new Set<string>(block.setup?.skipped ?? [])
  if (on) list.add(unitId)
  else list.delete(unitId)
  if (list.size) (block.setup ??= {}).skipped = [...list].sort()
  else if (block.setup) {
    delete block.setup.skipped
    if (!Object.keys(block.setup).length) delete block.setup
  }
  fs.writeFileSync(file, JSON.stringify(pkg, null, indent) + "\n")
  ws.pkg = pkg
  try {
    execFileSync("git", ["add", "--", "package.json"], { cwd: ws.root, stdio: "ignore" })
    execFileSync(
      "git",
      ["commit", "--quiet", "-m", `dreamteamer: ${on ? "skip" : "resume"} setup of ${unitId}`, "--", "package.json"],
      { cwd: ws.root, stdio: "ignore" }
    )
  } catch {
    /* no repo, or nothing to commit — the file is written either way */
  }
}

/**
 * `dt setup [<unit>] [--item <name>]… [--input k=v]… [--allow <kind>]… [--authorize] [--verify] [--skip] [--no-input] [--json]`
 * Exit: 0 done (pending and blocked steps printed), 1 a unit's apply failed (its blocked line names it — never a crash; D57), 2 usage, 3 a required input missing.
 */
export async function setupCommand(
  args: string[],
  { io = null }: { io?: ReturnType<typeof ttyIO> | null } = {}
): Promise<number> {
  // `--item=<name>` is `--item <name>`, as parseArgs reads every flag: never a scope silently dropped
  const argv = args.flatMap(a => {
    const m = /^(--(?:item|input|allow))=(.*)$/s.exec(a)
    return m ? [m[1], m[2]] : [a]
  })
  const ws = await openWorkspace()
  const processEnv = process.env
  // a terminal handed in (a test's fake one) is a terminal
  const tty = !!io || !!(process.stdin.isTTY && process.stdout.isTTY)
  const log = console.log
  const env = unitEnv(ws, processEnv)
  const json = argv.includes("--json")
  const noInput = json || argv.includes("--no-input")
  const flags = {
    authorize: argv.includes("--authorize"),
    verify: argv.includes("--verify"),
    skip: argv.includes("--skip"),
  }
  let allow: Set<string>, inputFlags: InputFlag[]
  try {
    allow = parseAllow(argv)
    inputFlags = parseInputFlags(argv)
  } catch (e) {
    if (e instanceof SetupUsage) {
      console.error(`✖ ${e.message}`)
      return EXIT.usage
    }
    throw e
  }
  const valued = ["--input", "--allow", "--item"]
  const target = argv.find((a, i) => !a.startsWith("--") && !valued.includes(argv[i - 1]))
  const itemNames = argv.flatMap((a, i) => (a === "--item" && argv[i + 1] ? [argv[i + 1]] : []))
  const all = units(ws)
  const chosen = target ? all.filter(u => u.id === target) : all
  if (target && !chosen.length) {
    console.error(`✖ no setup unit "${target}" — installed units: ${all.map(u => u.id).join(", ") || "(none)"}`)
    return EXIT.usage
  }
  if (!all.length) {
    log(
      "— no installed module declares setup — `dt status` lists what is installed, `dt install <package>` adds a module"
    )
    return EXIT.done
  }
  if (itemNames.length && !target) {
    console.error("✖ --item takes one unit: dt setup <unit> --item <name>")
    return EXIT.usage
  }
  if (flags.authorize && !target) {
    console.error("✖ --authorize takes one unit: dt setup <unit> --authorize")
    return EXIT.usage
  }
  if (flags.authorize && !tty) {
    console.error("✖ --authorize needs a terminal: the owner signs in; a script cannot")
    return EXIT.usage
  }
  if (flags.skip) {
    if (!target) {
      console.error("✖ --skip takes one unit: dt setup <unit> --skip")
      return EXIT.usage
    }
    setSkipped(ws, target, true)
    log(`— ${target}: skipped (dt setup ${target} to resume)`)
    return EXIT.done
  }
  if (target && skippedUnits(ws).includes(target)) {
    setSkipped(ws, target, false)
    log(`✔ ${target}: no longer skipped`)
  }
  const skipped = new Set(skippedUnits(ws))
  // --item: only the named items' actions run; the keys of the unit's other items are never asked for
  let scope: ItemScope | null = null
  try {
    scope = itemNames.length
      ? itemScope(chosen[0], itemNames, all, u => ({
          root: ws.root,
          ws,
          dt: null,
          env: unitEnvFor(u, env).env,
          tty: false,
          receiptDir: receiptDir(ws, u.id),
        }))
      : null
  } catch (e) {
    if (!(e instanceof SetupUsage)) throw e
    console.error(`✖ ${e.message}`)
    return EXIT.usage
  }
  const run = chosen
    .filter(u => !skipped.has(u.id))
    .map(u => (scope ? { ...u, inputs: (u.inputs ?? []).filter(i => !scope.outside.has(i.env)) } : u))
  const term = tty && !noInput ? (io ?? ttyIO()) : null
  const prompt = term?.prompt ?? null
  const ask = term?.ask ?? null
  let code: number = EXIT.done
  const results: UnitResult[] = []
  try {
    const filled = await fillInputs(run, { flags: inputFlags, env, tty, noInput, prompt, secret: secretNames(ws) })
    const written = new Map<string, { unit: string; value: unknown }>() // the keys this run's env actions wrote, by unit — one run never lets two units disagree on a key
    for (const u of run) {
      const r = await runUnit(ws, u, {
        inputs: filled.inputs.get(u.id) ?? {},
        allow,
        tty,
        ask,
        authorize: flags.authorize,
        verify: flags.verify,
        processEnv,
        api,
        drop: droppedKeys(filled.problems, u.id),
        written,
        only: scope?.only,
        held: scope?.held,
        layered: filled.layered.get(u.id),
      })
      const problems = filled.problems.filter(m => m.unit === u.id)
      const missing = [
        ...filled.missing.filter(m => m.unit === u.id).map(m => m.id),
        ...problems.filter(m => m.required).map(m => m.id),
      ]
      const f = fold(
        r.failed.length
          ? [...r.checks, ...r.failed.map(x => ({ id: x.id, status: "blocked", title: x.id, detail: x.message }))]
          : r.checks,
        {}
      )
      results.push({
        id: u.id,
        module: u.module,
        ...f,
        checks: r.checks,
        applied: r.applied,
        pending: r.pending,
        failed: r.failed,
        problems,
        needs: [...new Set([...missing, ...r.needs])],
        ...(scope?.waits.length ? { waits: scope.waits } : {}),
      })
      if (missing.length) code = Math.max(code, EXIT.needsInput)
      else if (r.failed.length && code === EXIT.done) code = EXIT.failed // D57: an apply that failed is a failure, never a 0
    }
    for (const u of chosen.filter(x => skipped.has(x.id)))
      results.push({
        id: u.id,
        module: u.module,
        ...fold([], { skipped: true }),
        checks: [],
        applied: [],
        pending: [],
        failed: [],
        needs: [],
      })
  } catch (e) {
    if (e instanceof SetupUsage) {
      console.error(`✖ ${e.message}`)
      return EXIT.usage
    }
    throw e
  } finally {
    if (term !== io) term?.close() // a terminal handed in is closed by whoever handed it in
  }
  if (json) {
    log(JSON.stringify({ workspace: { root: ws.root, name: ws.pkg?.name ?? null }, units: results }, null, 2))
    return code
  }
  for (const r of results) {
    const verified = r.verified ? ` · verified ${r.verified}` : ""
    log(
      `${r.state === "ready" ? "✔" : r.state === "blocked" ? "✖" : "—"} ${r.id}: ${r.state}${verified}${r.detail ? ` — ${r.detail}` : ""}`
    )
    for (const a of r.applied) log(`    ✔ ${a.id}${a.message ? ` — ${a.message}` : ""}`)
    for (const f of r.failed) log(`    ✖ ${f.id} — ${f.message}`)
    for (const p of r.problems ?? []) log(`    ✖ ${p.id} — ${p.reason}`)
    for (const p of r.pending) log(`    … ${p.id} (${p.why})${p.reason ? ` — ${p.reason}` : ""}`)
    for (const w of r.waits ?? [])
      log(`    ⧗ ${w.item} waits on ${w.dep}, ${w.state} there — /setup:run ${w.dep} (${w.run})`)
    if (r.needs.length) log(`    needs input: ${r.needs.join(", ")} — --input ${r.needs[0]}=<value>`)
    if (
      !flags.authorize &&
      (r.pending ?? []).some(p => p.runBy === "owner" || (p.effects ?? []).some(e => e.kind === "account"))
    )
      log(
        `    the owner's step (opens a browser): dt setup ${r.id}${r.needs.map(n => ` --input ${n}=<value>`).join("")} --authorize`
      )
  }
  return code
}

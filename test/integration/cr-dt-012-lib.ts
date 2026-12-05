// cr-dt-012's shared fixture: a workspace with a synthetic `env` items package (`@synthetic/layers`) and a
// package.json-only module (`@synthetic/plain`), compiled and committed, and a CLI runner with its own
// HOME (under the run's DT_TEST_HOME) and a minimal environment, so nothing from the caller's shell or
// home reaches a test. Invented names and values throughout.
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, git, ENGINE_ROOT, withProbeSetup } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"

export const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")

/** The items `@synthetic/layers` ships, by id (a key's id is the key, ESI D17); a test may add or replace some. */
export const LAYERS_ITEMS: Record<string, Record<string, unknown>> = {
  LAYERS_KEY: { name: "Layers key", description: "A synthetic key", kind: "env-var" },
  LAYERS_HOME: {
    name: "Layers home",
    description: "A synthetic folder",
    kind: "path",
    input: "path",
  },
  LAYERS_LANG: {
    name: "Layers language",
    kind: "env-var",
    needed: "optional",
    default: "auto",
    values: ["auto", "en", "fr"],
  },
  LAYERS_TOKEN: { name: "Layers token", kind: "env-var", secret: true },
  "layers-tool": { name: "Layers tool", kind: "tool", tool: { name: "layers-tool-synthetic-absent" } },
}

export interface EnvFixtureOptions {
  /** the items of `@synthetic/layers`; defaults to LAYERS_ITEMS */
  items?: Record<string, Record<string, unknown>>
  /** the items of a second items package, `@synthetic/other`; none by default */
  otherItems?: Record<string, Record<string, unknown>>
  /** extra `dreamteamer` keys of `@synthetic/layers`' package.json (env, vars, extension…) */
  layersPkg?: Record<string, unknown>
  /** files written beside its package.json (an extension's entry.js) */
  layersFiles?: Record<string, string>
  /** `@synthetic/plain`'s `dreamteamer.env`; null leaves the module out */
  plainEnv?: unknown[] | null
  /** the workspace's own `dreamteamer` keys (vars, env) */
  pkg?: Record<string, unknown>
  /** the workspace `.env` text, or null for none */
  dotenv?: string | null
  /** the workspace's own collections, by name */
  collections?: Record<string, Record<string, unknown>>
}

export type EnvFixture = Fixture & { home: string; userFile: string }

/** A fresh HOME under the run's temporary home: its own user file, never the real one. */
export function freshHome(): string {
  const base = process.env.DT_TEST_HOME
  if (!base) throw new Error("cr-dt-012 tests run under scripts/test.ts, which sets DT_TEST_HOME")
  return fs.mkdtempSync(path.join(base, "home-"))
}

export const userFileOf = (home: string): string => path.join(home, ".config", "dreamteamer", "env")

/** Write the user file under `home`, the folder 0700 and the file 0600 as the writer makes them. */
export function writeUserFile(home: string, text: string): string {
  const file = userFileOf(home)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, text, { mode: 0o600 })
  fs.chmodSync(file, 0o600)
  return file
}

function writePackage(root: string, name: string, dtKeys: Record<string, unknown>, files: Record<string, string> = {}) {
  const dir = path.join(root, "node_modules", name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify(
      { name, version: "1.0.0", type: "module", dreamteamer: dtKeys, files: Object.keys(files) },
      null,
      "\t"
    )
  )
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), text)
  }
  const pkgFile = path.join(root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.dependencies = { ...pkg.dependencies, [name]: "1.0.0" }
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  return dir
}

/** The fixture workspace, compiled and committed; `.env` (when given) is written after, untracked. */
export function envFixture(opts: EnvFixtureOptions = {}): EnvFixture {
  const f = workspace({ compile: false, pkg: opts.pkg ?? {}, collections: opts.collections ?? {} })
  const itemFiles = (items: Record<string, Record<string, unknown>>) =>
    Object.fromEntries(Object.entries(items).map(([id, fields]) => [`env-items/${id}.item.yaml`, dump(fields)]))
  writePackage(
    f.root,
    "@synthetic/layers",
    { ...(opts.layersPkg ?? {}) },
    { ...itemFiles(opts.items ?? LAYERS_ITEMS), ...(opts.layersFiles ?? {}) }
  )
  if (opts.otherItems) writePackage(f.root, "@synthetic/other", {}, itemFiles(opts.otherItems))
  if (opts.plainEnv !== null) writePackage(f.root, "@synthetic/plain", { env: opts.plainEnv ?? ["PLAIN_KEY"] })
  const home = freshHome()
  const fx = Object.assign(f, { home, userFile: userFileOf(home) })
  const c = run(fx, ["compile"])
  if (c.code !== 0) throw new Error(`fixture compile failed:\n${c.stdout}\n${c.stderr}`)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: env layers"])
  if (opts.dotenv != null) fs.writeFileSync(path.join(f.root, ".env"), opts.dotenv)
  return fx
}

export interface RunOptions {
  /** the shell layer: what the CLI's process environment exports beyond PATH, HOME and git's identity */
  env?: Record<string, string>
  /** stdin text (a pipe) */
  input?: string
  cwd?: string
  /** node flags before the bin (`--import <stub>`) */
  node?: string[]
  home?: string
}

/** The CLI's minimal environment under `home`: the shell layer is exactly `env`. */
export const cliEnv = (home: string, env: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  PATH: process.env.PATH ?? "",
  HOME: home,
  USERPROFILE: home,
  TMPDIR: process.env.TMPDIR ?? "",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.invalid",
  ...env,
})

/** The CLI, with the fixture's HOME and a minimal environment: the shell layer is exactly `env`. */
export function run(fx: { root: string; home: string }, args: string[], o: RunOptions = {}) {
  const r = spawnSync(process.execPath, [...(o.node ?? []), BIN, ...args], {
    cwd: o.cwd ?? fx.root,
    encoding: "utf8",
    timeout: 60_000,
    killSignal: "SIGKILL",
    input: o.input ?? "",
    env: cliEnv(o.home ?? fx.home, o.env),
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", out: (r.stdout ?? "") + (r.stderr ?? "") }
}

/** The synthetic setup provider (`@probe/setup`, unit `probe`, keys PROBE_HOME, PROBE_LABEL, PROBE_TOKEN_PATH), compiled. */
export function probeFixture(): EnvFixture {
  const f = workspace({ compile: false })
  withProbeSetup(f.root)
  const home = freshHome()
  const fx = Object.assign(f, { home, userFile: userFileOf(home) })
  const c = run(fx, ["compile"])
  if (c.code !== 0) throw new Error(`fixture compile failed:\n${c.stdout}\n${c.stderr}`)
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: probe"])
  return fx
}

/** A compiled fixture whose engine is a file: dependency, so `dt install … --from` resolves from disk. */
export function offlineFixture(): EnvFixture {
  const f = workspace()
  const pkgFile = path.join(f.root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.dependencies = { ...pkg.dependencies, dreamteamer: `file:${ENGINE_ROOT}` }
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  git(f.root, ["add", "-A"])
  if (git(f.root, ["status", "--porcelain"])) git(f.root, ["commit", "-qm", "fixture: offline engine"])
  const home = freshHome()
  return Object.assign(f, { home, userFile: userFileOf(home) })
}

/**
 * A linked worktree of `fx` whose `.env` is the link `dt install` makes to the primary's (absolute), its
 * node_modules a link to the primary's, compiled. `link` overrides where `.env` points.
 */
export function linkedWorktree(fx: EnvFixture, link: string = path.join(fx.root, ".env")): EnvFixture {
  const dir = path.join(fs.mkdtempSync(path.join(process.env.DT_TEST_HOME as string, "wt-")), "wt")
  git(fx.root, ["worktree", "add", "-q", dir, "-b", `wt-${path.basename(path.dirname(dir))}`])
  fs.symlinkSync(path.join(fx.root, "node_modules"), path.join(dir, "node_modules"), "dir")
  fs.symlinkSync(link, path.join(dir, ".env"))
  const wt = {
    ...fx,
    root: dir,
    ws: { root: dir, pkg: JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) },
  }
  const c = run(wt, ["compile"])
  if (c.code !== 0) throw new Error(`worktree compile failed:\n${c.stdout}\n${c.stderr}`)
  return wt as EnvFixture
}

/** Run `fn` with this process's HOME (and so `userEnvPath()`) set to `home`. */
export function withHome<T>(home: string, fn: () => T): T {
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  process.env.HOME = home
  process.env.USERPROFILE = home
  try {
    return fn()
  } finally {
    process.env.HOME = before.HOME
    process.env.USERPROFILE = before.USERPROFILE
  }
}

/** Run `fn` as the CLI would run in `dir` under `home`: the process's cwd, HOME and USERPROFILE, restored after. */
export async function inside<T>(dir: string, home: string, fn: () => Promise<T>): Promise<T> {
  const before = { cwd: process.cwd(), HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  process.chdir(dir)
  process.env.HOME = home
  process.env.USERPROFILE = home
  try {
    return await fn()
  } finally {
    process.chdir(before.cwd)
    process.env.HOME = before.HOME
    process.env.USERPROFILE = before.USERPROFILE
  }
}

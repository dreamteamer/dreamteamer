// cr-dt-012's shared fixture: a workspace with a synthetic items package (`@synthetic/layers`) and a
// package.json-only module (`@synthetic/plain`), compiled and committed, and a CLI runner with its own
// HOME (under the run's DT_TEST_HOME) and a minimal environment, so nothing from the caller's shell or
// home reaches a test. Invented names and values throughout.
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, git, ENGINE_ROOT } from "../helpers/ws.ts"
import type { Fixture } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"

export const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")

/** The items `@synthetic/layers` ships, by file name; a test may add or replace some. */
export const LAYERS_ITEMS: Record<string, Record<string, unknown>> = {
  "layers-key": { name: "Layers key", description: "A synthetic key", kind: "env-var", env: "LAYERS_KEY" },
  "layers-home": {
    name: "Layers home",
    description: "A synthetic folder",
    kind: "path",
    env: "LAYERS_HOME",
    input: "path",
  },
  "layers-lang": {
    name: "Layers language",
    kind: "env-var",
    env: "LAYERS_LANG",
    needed: "optional",
    default: "auto",
    values: ["auto", "en", "fr"],
  },
  "layers-token": { name: "Layers token", kind: "env-var", env: "LAYERS_TOKEN", secret: true },
  "layers-tool": { name: "Layers tool", kind: "tool", tool: { name: "layers-tool-synthetic-absent" } },
}

export interface EnvFixtureOptions {
  /** the items of `@synthetic/layers`; defaults to LAYERS_ITEMS */
  items?: Record<string, Record<string, unknown>>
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
  const f = workspace({ compile: false, pkg: opts.pkg ?? {} })
  const items = opts.items ?? LAYERS_ITEMS
  const itemFiles = Object.fromEntries(
    Object.entries(items).map(([n, fields]) => [`env-setup-items/${n}.env-setup-item.yaml`, dump(fields)])
  )
  writePackage(
    f.root,
    "@synthetic/layers",
    { ...(opts.layersPkg ?? {}) },
    { ...itemFiles, ...(opts.layersFiles ?? {}) }
  )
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

/** The CLI, with the fixture's HOME and a minimal environment: the shell layer is exactly `env`. */
export function run(fx: { root: string; home: string }, args: string[], o: RunOptions = {}) {
  const r = spawnSync(process.execPath, [...(o.node ?? []), BIN, ...args], {
    cwd: o.cwd ?? fx.root,
    encoding: "utf8",
    timeout: 60_000,
    killSignal: "SIGKILL",
    input: o.input ?? "",
    env: {
      PATH: process.env.PATH ?? "",
      HOME: o.home ?? fx.home,
      USERPROFILE: o.home ?? fx.home,
      TMPDIR: process.env.TMPDIR ?? "",
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid",
      ...(o.env ?? {}),
    },
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", out: (r.stdout ?? "") + (r.stderr ?? "") }
}

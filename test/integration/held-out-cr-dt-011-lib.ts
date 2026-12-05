// Shared by the held-out tests of cr-dt-011 (the `env` collection), written by the test stage: the real
// binary against a workspace under the system temp folder, HOME there too, synthetic packages only.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { ENGINE_ROOT } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"

export const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
export const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dt-held-out-011-"))
process.on("exit", () => {
  if (!process.env.DT_KEEP_FIXTURES) fs.rmSync(scratch, { recursive: true, force: true })
})

// loaded before the engine: every way out to the network throws, and is logged outside the workspace
export const DENY = path.join(scratch, "deny-network.mjs")
fs.writeFileSync(
  DENY,
  `import fs from "node:fs"; import net from "node:net"; import dns from "node:dns"; import http from "node:http"; import https from "node:https"
const log = what => { fs.appendFileSync(process.env.DENY_LOG, what + "\\n"); throw new Error("network denied: " + what) }
net.Socket.prototype.connect = function () { log("net.connect") }
net.connect = net.createConnection = () => log("net.connect")
dns.lookup = () => log("dns.lookup"); dns.promises.lookup = async () => log("dns.lookup")
http.request = http.get = () => log("http.request"); https.request = https.get = () => log("https.request")
globalThis.fetch = async () => log("fetch")
`
)
export const DENY_LOG = path.join(scratch, "denied.log")

export const baseEnv = (root: string): Record<string, string> => {
  const home = path.join(root, ".home")
  fs.mkdirSync(home, { recursive: true })
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.invalid",
    DENY_LOG,
  }
}

export interface Ran {
  code: number | null
  stdout: string
  stderr: string
  ms: number
}

export const run = (root: string, args: string[], env: Record<string, string> = {}, timeout = 60_000): Ran => {
  const t = Date.now()
  const r = spawnSync(process.execPath, ["--import", DENY, BIN, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout,
    killSignal: "SIGKILL",
    env: { ...baseEnv(root), ...env },
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", ms: Date.now() - t }
}

/** `setupStatus(ws)` from the built engine's api, in its own process, network denied. */
export const setupStatusOf = (root: string, env: Record<string, string> = {}, timeout = 60_000): Ran => {
  const api = path.join(ENGINE_ROOT, "dist", "api.js")
  const t = Date.now()
  const r = spawnSync(
    process.execPath,
    [
      "--import",
      DENY,
      "--input-type=module",
      "-e",
      `const api = await import(${JSON.stringify(api)}); const ws = await api.openWorkspace(process.cwd()); process.stdout.write(JSON.stringify(api.setupStatus(ws)))`,
    ],
    { cwd: root, encoding: "utf8", timeout, killSignal: "SIGKILL", env: { ...baseEnv(root), ...env } }
  )
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", ms: Date.now() - t }
}

// a pseudo-terminal (python3's pty), so stdin and stdout are both TTYs; every `[y/N]` gets `answer`
const PTY = `
import json, os, pty, select, sys
argv, answer = json.loads(sys.argv[1]), sys.argv[2]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)
out, asked = b"", 0
while True:
    r, _, _ = select.select([fd], [], [], 30)
    if not r:
        break
    try:
        data = os.read(fd, 4096)
    except OSError:
        break
    if not data:
        break
    out += data
    while out.count(b"[y/N]") > asked:
        asked += 1
        os.write(fd, (answer + "\\n").encode())
sys.stdout.write(out.decode("utf8", "replace"))
_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status))
`
export const ptyRun = (root: string, args: string[], answer: string, env: Record<string, string> = {}): Ran => {
  const t = Date.now()
  const r = spawnSync("python3", ["-c", PTY, JSON.stringify([process.execPath, BIN, ...args]), answer], {
    cwd: root,
    encoding: "utf8",
    timeout: 90_000,
    killSignal: "SIGKILL",
    env: { ...baseEnv(root), ...env },
  })
  return { code: r.status, stdout: (r.stdout ?? "").replace(/\r\n/g, "\n"), stderr: r.stderr ?? "", ms: Date.now() - t }
}

/** One item source, `env-items/<id>.item.yaml`: a key item's id is its key, any other a lowercase slug. */
export const writeItem = (dir: string, id: string, fields: Record<string, unknown>): void => {
  fs.mkdirSync(path.join(dir, "env-items"), { recursive: true })
  fs.writeFileSync(path.join(dir, "env-items", `${id}.item.yaml`), dump(fields))
}

/** A package in the workspace's node_modules, declared in its package.json, the way npm would leave it. */
export const install = (
  root: string,
  name: string,
  manifest: Record<string, unknown>,
  files: Record<string, string> = {}
): string => {
  const dir = path.join(root, "node_modules", name)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", ...manifest }))
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), text)
  }
  const pkgFile = path.join(root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.dependencies = { ...pkg.dependencies, [name]: String(manifest.version ?? "1.0.0") }
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  return dir
}

/** An extension entry whose units are built from `body` (JS source of an array expression of units). */
export const extensionEntry = (body: string): string =>
  `import fs from "node:fs"\nexport const apiVersion = 1\nconst logApply = (ctx, id) => { if (ctx.env?.HO_LOG) fs.appendFileSync(ctx.env.HO_LOG, id + "\\n") }\nexport default () => ({ setup: ${body} })\n`

/** The SETUP section of `dt status`. */
export const setupSection = (out: string): string => out.split("setup:\n")[1] ?? ""
export const statusLine = (out: string, unit: string): string =>
  setupSection(out)
    .split("\n")
    .find(l => new RegExp(`^  ${unit}\\s`).test(l)) ?? ""
/** One capability's block of `dt doctor`: its heading and the rows under it. */
export const doctorBlock = (out: string, name: string): string => {
  const lines = out.split("\n")
  const at = lines.findIndex(l => l.startsWith(`${name} — `))
  if (at === -1) return ""
  const rest = lines.slice(at + 1)
  const end = rest.findIndex(l => !l.startsWith("  "))
  return [lines[at], ...rest.slice(0, end === -1 ? rest.length : end)].join("\n")
}
export const listed = (root: string, env: Record<string, string> = {}): Record<string, any> => {
  const r = run(root, ["list", "env", "--json"], env)
  if (r.code !== 0) throw new Error(`dt list env --json: exit ${r.code}\n${r.stderr}`)
  return Object.fromEntries(JSON.parse(r.stdout).map(x => [x.id, x]))
}

/** The fixture moved under the system temp folder, so a `dt setup` run has its workspace and HOME there. */
export const underTmp = (root: string): string => {
  const dest = fs.mkdtempSync(path.join(scratch, "ws-"))
  fs.cpSync(root, dest, { recursive: true, dereference: false, verbatimSymlinks: true })
  return dest
}

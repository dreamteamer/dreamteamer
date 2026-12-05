// `dt setup <unit> --item <name>` (cr-dt-011, ESI D9): only the named items' actions and their same-unit
// dependencies run, each with its own consent; the unit's other actions are listed, never offered; a
// dependency in another unit is reported with its state and command and nothing of it runs. A cache
// item's download facts are printed above its action's preview; a permission item is the owner's act,
// which no flag runs. The synthetic package: test/fixtures/setup-items-five-kinds.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, writeModule, installFixture, ENGINE_ROOT, git, readFile } from "../helpers/ws.ts"
import { dump } from "../../src/lib/yaml.ts"

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")

const baseEnv = (root: string): Record<string, string> => {
  const home = path.join(root, ".home")
  fs.mkdirSync(home, { recursive: true })
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.invalid",
    FIVE_LOG: path.join(root, ".five-log"),
  }
}
const run = (root: string, args: string[], env: Record<string, string> = {}) => {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    killSignal: "SIGKILL",
    env: { ...baseEnv(root), ...env },
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }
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
const ptyRun = (root: string, args: string[], answer: string, env: Record<string, string> = {}) => {
  const r = spawnSync("python3", ["-c", PTY, JSON.stringify([process.execPath, BIN, ...args]), answer], {
    cwd: root,
    encoding: "utf8",
    timeout: 90_000,
    killSignal: "SIGKILL",
    env: { ...baseEnv(root), ...env },
  })
  return { code: r.status, stdout: (r.stdout ?? "").replace(/\r\n/g, "\n"), stderr: r.stderr ?? "" }
}

const applied = (root: string): string[] => (readFile(root, ".five-log") ?? "").split("\n").filter(Boolean)

const fiveKinds = () => {
  const f = workspace({ compile: false })
  installFixture(f.root, "setup-items-five-kinds")
  git(f.root, ["add", "-A"])
  git(f.root, ["commit", "-qm", "fixture: five kinds"])
  const c = run(f.root, ["compile"])
  assert.equal(c.code, 0, c.stderr + c.stdout)
  return f
}

test("cr-dt-011 item only: --item runs the named item's action and its same-unit dependency, and lists the others without offering them", () => {
  const f = fiveKinds()
  const r = run(f.root, [
    "setup",
    "five",
    "--item",
    "five-model",
    "--input",
    "FIVE_HOME=five-home",
    "--allow",
    "download",
    "--allow",
    "machine",
  ])
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.deepEqual(applied(f.root), ["fetch-model"], "only the named item's action reached apply; tune never did")
  assert.match(r.stdout, /✔ item:five-home — wrote \.env \(FIVE_HOME\)/, "its same-unit dependency ran first")
  assert.match(r.stdout, /✔ fetch-model/)
  assert.match(r.stdout, /… tune \(not named by --item\)/)
  assert.match(r.stdout, /… item:five-key \(needs input\)/, "another item's key is listed, never asked for")
  assert.doesNotMatch(readFile(f.root, ".env") ?? "", /FIVE_KEY/)
  // an item the unit does not have is a usage error naming its items
  const bad = run(f.root, ["setup", "five", "--item", "nope"])
  assert.equal(bad.code, 2)
  assert.match(
    bad.stderr,
    /unit five has no item nope — its items: five-access, five-home, five-key, five-model, five-tool/
  )
  assert.equal(run(f.root, ["setup", "--item", "five-model"]).code, 2, "--item takes one unit")
})

test("cr-dt-011 cr1 item equals: --item=<name> runs exactly what --item <name> runs, and never plans the whole unit", () => {
  const spaced = fiveKinds()
  const a = run(spaced.root, [
    "setup",
    "five",
    "--item",
    "five-model",
    "--input",
    "FIVE_HOME=five-home",
    "--allow",
    "download",
    "--allow",
    "machine",
  ])
  assert.equal(a.code, 0, a.stderr + a.stdout)
  const joined = fiveKinds()
  const b = run(joined.root, [
    "setup",
    "five",
    "--item=five-model",
    "--input=FIVE_HOME=five-home",
    "--allow=download",
    "--allow=machine",
  ])
  assert.equal(b.code, a.code, b.stderr + b.stdout)
  assert.deepEqual(applied(joined.root), ["fetch-model"], "only the named item's action reached apply; tune never did")
  assert.equal(b.stdout, a.stdout.split(spaced.root).join(joined.root))
  assert.equal(readFile(joined.root, ".env"), readFile(spaced.root, ".env"))
  assert.doesNotMatch(readFile(joined.root, ".env") ?? "", /FIVE_KEY/)
})

test("cr-dt-011 cross unit: a dependency in another unit is reported with its state and command; nothing of it runs and the item waits", () => {
  const f = fiveKinds()
  const other = writeModule(f.root, "other")
  fs.mkdirSync(path.join(other, "env-setup-items"))
  fs.writeFileSync(
    path.join(other, "env-setup-items", "other-key.env-setup-item.yaml"),
    dump({
      name: "Other key",
      kind: "env-var",
      env: "OTHER_KEY",
      depends_on: ["env-setup-items/five-kinds/five-key"],
    })
  )
  assert.equal(run(f.root, ["compile"]).code, 0)
  const r = run(f.root, [
    "setup",
    "other",
    "--item",
    "other-key",
    "--input",
    "OTHER_KEY=synthetic",
    "--allow",
    "download",
  ])
  assert.equal(r.code, 0, r.stderr + r.stdout)
  assert.match(
    r.stdout,
    /⧗ other\/other-key waits on env-setup-items\/five-kinds\/five-key, missing there — \/setup:run env-setup-items\/five-kinds\/five-key \(dt setup five --item five-key\)/
  )
  assert.match(r.stdout, /… item:other-key \(waits on env-setup-items\/five-kinds\/five-key \(missing\)\)/)
  assert.deepEqual(applied(f.root), [], "nothing of the five unit ran")
  assert.doesNotMatch(readFile(f.root, ".env") ?? "", /FIVE_KEY|OTHER_KEY/, "neither key was written")
  // once the dependency reads ready, the item runs
  const ok = run(f.root, ["setup", "other", "--item", "other-key", "--input", "OTHER_KEY=synthetic"], {
    FIVE_KEY: "set",
  })
  assert.equal(ok.code, 0, ok.stderr + ok.stdout)
  assert.match(ok.stdout, /✔ item:other-key — wrote \.env \(OTHER_KEY\)/)
})

test("cr-dt-011 line 6: in a terminal with every --allow and --authorize, a permission item prints its instruction and nothing runs for it", () => {
  const f = fiveKinds()
  const r = ptyRun(
    f.root,
    [
      "setup",
      "five",
      "--input",
      "FIVE_HOME=five-home",
      "--input",
      "FIVE_KEY=synthetic",
      "--allow",
      "download",
      "--allow",
      "network",
      "--allow",
      "machine",
      "--authorize",
    ],
    "y"
  )
  assert.equal(r.code, 0, r.stdout + r.stderr)
  assert.match(
    r.stdout,
    /… item:five-access \(the owner's act\) — System Settings › Privacy & Security › Full Disk Access: switch on FiveHelper, and no other program\. After a rebuild or re-sign, switch it off and on\. Only the helper needs it, never a terminal\./
  )
  assert.deepEqual(
    applied(f.root).sort(),
    ["fetch-model", "tune"],
    "the unit's own actions ran; nothing for the permission"
  )
  assert.doesNotMatch(r.stdout, /✔ item:five-access/)
})

test("cr-dt-011 download block: a cache item's four facts are printed above its action's preview at the prompt and in the --json pending action", () => {
  const f = fiveKinds()
  fs.writeFileSync(path.join(f.root, ".env"), "FIVE_HOME=five-home\n")
  const t = ptyRun(f.root, ["setup", "five", "--item", "five-model"], "n")
  assert.equal(t.code, 0, t.stdout + t.stderr)
  assert.match(
    t.stdout,
    /download the model — download\n {4}download from https:\/\/example\.invalid\/five\/model\.bin · size 12 bytes · licence MIT · checksum sha256:0{64}\n {4}download: model\.bin into FIVE_HOME \(synthetic, 12 bytes\)\n {2}run it\? \[y\/N\]/
  )
  assert.deepEqual(applied(f.root), [], "declined: nothing ran")
  const j = run(f.root, ["setup", "five", "--item", "five-model", "--json"])
  assert.equal(j.code, 0, j.stderr)
  const fetch = JSON.parse(j.stdout).units[0].pending.find(p => p.id === "fetch-model")
  assert.deepEqual(fetch.download, {
    source: "https://example.invalid/five/model.bin",
    size: "12 bytes",
    licence: "MIT",
    checksum: `sha256:${"0".repeat(64)}`,
  })
})

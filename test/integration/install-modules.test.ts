// `dt install <spec…>` through the real binary, offline: every module comes from a folder of
// tarballs (`--from`), the engine itself is a `file:` dependency, and npm never asks a registry.
// The scenarios are the design's install contract, step by step: resolve and refuse before npm,
// npm --save-exact, verify, compile (and restore on refusal), the safe setup, the scoped commit.
import { test, describe, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { workspace, ENGINE_ROOT, git, ownNotes, treeHash, readFile } from "../helpers/ws.ts"
import { buildRegistry } from "../fixtures/registry/build.ts"
import { openWorkspace } from "../../src/api.ts"
import { installModules } from "../../src/install/installModules.ts"

const BIN = path.join(ENGINE_ROOT, "bin", "dreamteamer.js")
let REG
before(() => {
  REG = buildRegistry()
})

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "dt-home-"))
const run = (root, args, env = {}) => {
  const home = HOME
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 180_000,
    killSignal: "SIGKILL",
    env: {
      PATH: process.env.PATH,
      HOME: home,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid",
      ...env,
    },
  })
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", home }
}
/** A compiled fixture whose engine is a file: dependency, so npm resolves everything from disk. */
function offline(opts: Parameters<typeof workspace>[0] = {}) {
  const ws = workspace(opts)
  const pkgFile = path.join(ws.root, "package.json")
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"))
  pkg.dependencies = { ...pkg.dependencies, dreamteamer: `file:${ENGINE_ROOT}` }
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, "\t") + "\n")
  git(ws.root, ["add", "-A"])
  if (git(ws.root, ["status", "--porcelain"])) git(ws.root, ["commit", "-qm", "fixture: offline engine"])
  return ws
}
const installed = (root, name) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8")).version
  } catch {
    return null
  }
}
/**
 * The version package.json pins `name` at: an exact version, or — offline, from --from — the version in
 * the one tarball a `file:` spec names (npm writes the tarball path, which is just as exact).
 */
const pinOf = (root: string, name: string): string | null => {
  const spec = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).dependencies?.[name]
  if (spec == null) return null
  const m = /^file:.*-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.tgz$/.exec(spec)
  return m ? m[1] : spec
}
const lastCommit = root => ({
  subject: git(root, ["log", "-1", "--pretty=%s"]),
  files: git(root, ["show", "--name-only", "--pretty=", "HEAD"]).split("\n").filter(Boolean).sort(),
})

describe("dt install <spec> — closure, compile, safe setup, scoped commit", () => {
  test("a module and the module it declares it needs, pinned, compiled, committed in one scoped commit", () => {
    const ws = offline()
    const r = run(ws.root, ["install", "@fix/a", "--from", REG])
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.match(r.stdout, /install: @fix\/b@1\.0\.0, @fix\/a@1\.1\.0/, "dependencies first, the newest in the folder")
    assert.equal(installed(ws.root, "@fix/a"), "1.1.0", "the newest in the folder")
    assert.equal(installed(ws.root, "@fix/b"), "1.0.0", "the declared dependency")
    assert.ok(fs.existsSync(path.join(ws.root, ".dreamteamer", "collections", "fixas.collection.yaml")), "compiled")
    const c = lastCommit(ws.root)
    assert.match(c.subject, /^dreamteamer: install @fix\/b, @fix\/a$/)
    // the two files npm rewrote, and .env.example when compile touched it — never .env, never data
    assert.ok(
      c.files.every(f => [".env.example", "package-lock.json", "package.json"].includes(f)),
      c.files.join(",")
    )
    assert.ok(c.files.includes("package.json") && c.files.includes("package-lock.json"))
    assert.equal(git(ws.root, ["status", "--porcelain"]), "", "nothing left uncommitted")
    // again: nothing to do, nothing changed
    const before = treeHash(ws.root)
    const again = run(ws.root, ["install", "@fix/a", "--from", REG])
    assert.equal(again.code, 0, again.stderr)
    assert.match(again.stdout, /already installed/)
    assert.equal(treeHash(ws.root), before)
  })

  test("a ring, an engine floor this engine does not meet, a package that is not a module, a name the folder lacks", () => {
    const ws = offline()
    const h = treeHash(ws.root)
    const ring = run(ws.root, ["install", "@fix/ring-x", "--from", REG])
    assert.equal(ring.code, 1)
    assert.match(ring.stderr, /ring in dreamteamer\.dependencies or preset: @fix\/ring-x → @fix\/ring-y → @fix\/ring-x/)
    const old = run(ws.root, ["install", "@fix/old", "--from", REG])
    assert.equal(old.code, 1)
    assert.match(
      old.stderr,
      /@fix\/old@1\.0\.0 needs engine ">=99\.0\.0" — this is [\d.]+; choose a version: dt install @fix\/old@<version>/
    )
    const plain = run(ws.root, ["install", "plain", "--from", REG])
    assert.equal(plain.code, 1)
    assert.match(plain.stderr, /plain@1\.0\.0 is not a dreamteamer module \(no dreamteamer key in its package\.json\)/)
    const none = run(ws.root, ["install", "@fix/nope", "--from", REG])
    assert.equal(none.code, 1)
    assert.match(none.stderr, /no @fix\/nope in /)
    assert.equal(treeHash(ws.root), h, "nothing was written by any refusal")
  })

  test("a dependency that is not a module is refused naming BOTH: the package and the module that needs it", () => {
    const ws = offline()
    const r = run(ws.root, ["install", "@fix/needs-plain", "--from", REG])
    assert.equal(r.code, 1)
    assert.match(r.stderr, /plain@1\.0\.0 is not a dreamteamer module .* — needed by @fix\/needs-plain/)
    assert.equal(installed(ws.root, "plain"), null)
    assert.equal(installed(ws.root, "@fix/needs-plain"), null)
  })

  test("two explicit specs of one module at different versions are refused before npm, naming both", () => {
    const ws = offline()
    const r = run(ws.root, ["install", "@fix/a@1.0.0", "@fix/a@1.1.0", "--from", REG])
    assert.equal(r.code, 1, r.stdout)
    assert.match(r.stderr, /@fix\/a is asked for at 1\.0\.0 and at 1\.1\.0 — one version per call/)
    assert.equal(installed(ws.root, "@fix/a"), null)
    assert.equal(git(ws.root, ["status", "--porcelain"]), "")
  })

  test("when the restoring npm itself fails after a compile refusal, the message says what is NOT restored instead of claiming the pre-image", async () => {
    const ws = offline({ collections: ownNotes() })
    assert.equal(run(ws.root, ["install", "@fix/b", "--from", REG]).code, 0)
    // a package whose compile will refuse (a collection colliding with the workspace's own), and an npm that fails on the restore
    const handle = await openWorkspace(ws.root)
    const npm = (() => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dt-npm-"))
      const f = path.join(dir, "npm")
      fs.writeFileSync(
        f,
        `#!/usr/bin/env node\nconst { spawnSync } = require('child_process');\nconst args = process.argv.slice(2);\nif (args[0] === '--version') { console.log('11.0.0'); process.exit(0); }\nif (args.length === 3 && args[0] === 'install') process.exit(42);\nconst r = spawnSync('npm', args, { stdio: 'inherit' }); process.exit(r.status ?? 1);\n`,
        { mode: 0o755 }
      )
      return f
    })()
    const log = []
    const stderr = console.error
    const err = []
    console.error = (...a) => err.push(a.join(" "))
    let code
    try {
      code = await installModules(handle, [path.join(REG, "probe-collide-1.0.0.tgz")], {
        open: openWorkspace,
        npm,
        log: l => log.push(l),
      })
    } finally {
      console.error = stderr
    }
    assert.equal(code, 1)
    const text = err.join("\n")
    assert.match(text, /install refused/)
    assert.match(text, /restore FAILED \(npm exited 42\)/, "the failed restore is named, not hidden")
    assert.doesNotMatch(text, /are as before the call/)
  })

  test("a compile refusal restores package.json, the lockfile and node_modules, and says so", () => {
    const ws = offline({ collections: ownNotes() })
    assert.equal(run(ws.root, ["install", "@fix/b", "--from", REG]).code, 0)
    const pkg = readFile(ws.root, "package.json"),
      lock = readFile(ws.root, "package-lock.json")
    const mods = fs.readdirSync(path.join(ws.root, "node_modules")).sort()
    const r = run(ws.root, ["install", "@probe/collide", "--from", REG])
    assert.equal(r.code, 1)
    assert.match(r.stderr, /install refused: compile error: name collision on collection "notes"/)
    assert.match(r.stderr, /package\.json, package-lock\.json and node_modules are as before the call/)
    assert.equal(readFile(ws.root, "package.json"), pkg)
    assert.equal(readFile(ws.root, "package-lock.json"), lock)
    assert.deepEqual(fs.readdirSync(path.join(ws.root, "node_modules")).sort(), mods)
    assert.equal(git(ws.root, ["status", "--porcelain"]), "")
  })

  test("the safe part of setup runs on install; a required input missing without a TTY is exit 3; a repeat changes nothing", () => {
    const ws = offline()
    const r = run(ws.root, ["install", "@probe/setup", "--from", REG, "--input", "label=demo"])
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.match(r.stdout, /✔ make-home — wrote \.env/)
    assert.match(r.stdout, /… fetch \(needs --allow download\)/)
    assert.match(readFile(ws.root, ".env"), /^PROBE_LABEL=demo$/m)
    // .env is ignored, never in the install commit
    assert.ok(!lastCommit(ws.root).files.includes(".env"))
    const before = treeHash(ws.root)
    const again = run(ws.root, ["install", "@probe/setup", "--from", REG, "--input", "label=demo"])
    assert.equal(again.code, 0)
    assert.equal(treeHash(ws.root), before)
    const w = offline()
    const n = run(w.root, ["install", "@probe/setup", "--from", REG, "--no-input"])
    assert.equal(n.code, 3, n.stderr)
    assert.ok(
      fs.existsSync(path.join(w.root, "node_modules", "@probe", "setup")),
      "installed and compiled before the input was asked for"
    )
    assert.match(n.stdout, /needs input: label/)
  })

  test("a folder spec is a development link: status says linked, and a pin is refused as linked", () => {
    const ws = offline()
    const r = run(
      ws.root,
      ["install", path.join(REG, "..", "nonexistent-to-force-folder-form")]
        .slice(0, 0)
        .concat(["install", path.join(ENGINE_ROOT, "test", "fixtures", "registry", "src", "fix-b-1.0.0")])
    )
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.ok(fs.lstatSync(path.join(ws.root, "node_modules", "@fix", "b")).isSymbolicLink())
    const s = run(ws.root, ["status"])
    assert.match(s.stdout, /@fix\/b\s+node_modules.*linked/)
    const p = run(ws.root, ["install", "@fix/b@1.0.0", "--from", REG])
    assert.equal(p.code, 1)
    assert.match(p.stderr, /@fix\/b is a development link \(not pinned\)/)
  })

  test("a folder install of a module that builds: skills stage from its dist/skills, and dt run finds its script", () => {
    const ws = offline()
    const src = fs.mkdtempSync(path.join(os.tmpdir(), "dt-built-"))
    fs.mkdirSync(path.join(src, "dist", "skills", "greet", "bin"), { recursive: true })
    fs.mkdirSync(path.join(src, "dist", "bin"), { recursive: true })
    fs.mkdirSync(path.join(src, "skills", "greet", "bin"), { recursive: true })
    fs.writeFileSync(
      path.join(src, "package.json"),
      JSON.stringify({
        name: "@fix/built",
        version: "1.0.0",
        type: "module",
        dreamteamer: {
          description: "Greets the Northwind team.",
          skills: "dist/skills",
          scripts: { report: "dist/bin/report.js" },
        },
      })
    )
    const skill = '---\nname: greet\ndescription: "Use when Dana Oren asks for a greeting."\n---\n'
    fs.writeFileSync(path.join(src, "skills", "greet", "SKILL.md"), skill)
    fs.writeFileSync(path.join(src, "skills", "greet", "bin", "greet.mts"), 'const who: string = "Sam Diaz"\n')
    fs.writeFileSync(path.join(src, "dist", "skills", "greet", "SKILL.md"), skill)
    fs.writeFileSync(path.join(src, "dist", "skills", "greet", "bin", "greet.mjs"), 'console.log("Sam Diaz")\n')
    fs.writeFileSync(
      path.join(src, "dist", "bin", "report.js"),
      'import fs from "node:fs"\nimport { fileURLToPath } from "node:url"\nconsole.log(fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) ? "entry" : "not-entry")\n'
    )
    const r = run(ws.root, ["install", src])
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.ok(fs.existsSync(path.join(ws.root, ".dreamteamer", "skills", "greet", "bin", "greet.mjs")))
    assert.ok(!fs.existsSync(path.join(ws.root, ".dreamteamer", "skills", "greet", "bin", "greet.mts")))
    const ran = run(ws.root, ["run", "@fix/built", "report"])
    assert.equal(ran.code, 0, ran.stderr)
    assert.equal(ran.stdout.trim(), "entry")
  })

  test("an npm below the floor is refused by name", async () => {
    // resolveNpm prefers the npm beside the running node, so the floor is exercised through the
    // injectable npm path rather than a PATH shim
    const ws = offline()
    const shim = path.join(ws.root, "npm")
    fs.writeFileSync(shim, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 6.14.18; exit 0; fi\nexit 1\n', {
      mode: 0o755,
    })
    const errors = []
    const orig = console.error
    console.error = (...a) => errors.push(a.join(" "))
    let code
    try {
      code = await installModules(await openWorkspace(ws.root), ["@fix/b", "--from", REG], {
        open: openWorkspace,
        npm: shim,
        log: () => {},
      })
    } finally {
      console.error = orig
    }
    assert.equal(code, 1)
    assert.match(errors.join("\n"), /dt install needs npm >=7 \(this is 6\.14\.18\)/)
  })

  test("interrupted after compile, before the commit: the next run commits what is pending and runs the setup; a third changes nothing", () => {
    const ws = offline()
    assert.equal(run(ws.root, ["install", "@fix/b", "--from", REG]).code, 0)
    // the state a kill, a Ctrl-D at a prompt or a usage error leaves: compiled, npm's two files modified, no commit
    git(ws.root, ["reset", "-q", "--mixed", "HEAD~1"])
    assert.match(git(ws.root, ["status", "--porcelain"]), /package\.json/)
    const r = run(ws.root, ["install", "@fix/b", "--from", REG])
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.match(r.stdout, /already installed: @fix\/b — .*committed/)
    assert.equal(git(ws.root, ["status", "--porcelain"]), "", "the pending files were committed")
    assert.equal(lastCommit(ws.root).subject, "dreamteamer: install @fix/b")
    const before = treeHash(ws.root)
    const third = run(ws.root, ["install", "@fix/b", "--from", REG])
    assert.equal(third.code, 0)
    assert.match(third.stdout, /nothing to do/)
    assert.equal(treeHash(ws.root), before)
  })

  test("a mistyped --input is ignored with a warning, never an abort after npm: the install is committed and names what is still needed; the corrected re-run runs the setup", () => {
    const ws = offline()
    const r = run(ws.root, ["install", "@probe/setup", "--from", REG, "--input", "lable=demo", "--no-input"])
    assert.equal(r.code, 3, r.stderr + r.stdout)
    assert.match(r.stdout + r.stderr, /⚠ --input lable= names no input of probe — ignored/)
    assert.match(r.stdout, /needs input: label/)
    assert.equal(git(ws.root, ["status", "--porcelain"]), "", "committed despite the typo")
    assert.equal(lastCommit(ws.root).subject, "dreamteamer: install @probe/setup")
    const again = run(ws.root, ["install", "@probe/setup", "--from", REG, "--input", "label=demo", "--no-input"])
    assert.equal(again.code, 0, again.stderr + again.stdout)
    assert.match(again.stdout, /✔ make-home — wrote \.env/)
    assert.match(readFile(ws.root, ".env"), /^PROBE_LABEL=demo$/m)
    assert.equal(git(ws.root, ["status", "--porcelain"]), "")
  })

  test("interrupted after npm, before compile: the next run finishes and a third changes nothing", async () => {
    const ws = offline()
    const handle = await openWorkspace(ws.root)
    let thrown = null
    try {
      await installModules(handle, ["@fix/b", "--from", REG], {
        open: openWorkspace,
        log: () => {},
        hooks: {
          afterNpm: () => {
            throw new Error("simulated power cut")
          },
        },
      })
    } catch (e) {
      thrown = e.message
    }
    assert.match(String(thrown), /simulated power cut/)
    assert.equal(installed(ws.root, "@fix/b"), "1.0.0", "npm had finished")
    assert.ok(
      !fs.existsSync(path.join(ws.root, ".dreamteamer", "collections", "fixbs.collection.yaml")),
      "compile had not"
    )
    const r = run(ws.root, ["install", "@fix/b", "--from", REG])
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.ok(fs.existsSync(path.join(ws.root, ".dreamteamer", "collections", "fixbs.collection.yaml")))
    assert.equal(git(ws.root, ["status", "--porcelain"]), "")
    const before = treeHash(ws.root)
    assert.equal(run(ws.root, ["install", "@fix/b", "--from", REG]).code, 0)
    assert.equal(treeHash(ws.root), before)
  })
})

// rnd/tests/dreamteamer/install-preset — CR-dt-008: a module preset installs its members at their
// pins, each member's own closure first, the preset itself last; a member installed at another
// version is refused before npm, naming the move.
describe("dt install <module preset> pins every member", () => {
  test("the members and their closure pinned exactly, the preset last, one commit", () => {
    const ws = offline()
    const r = run(ws.root, ["install", "@fix/set@1.0.0", "--from", REG])
    assert.equal(r.code, 0, r.stderr + r.stdout)
    for (const [name, v] of [
      ["@fix/set", "1.0.0"],
      ["@fix/a", "1.0.0"],
      ["@fix/b", "1.0.0"],
      ["@fix/c", "1.0.0"],
    ]) {
      assert.equal(pinOf(ws.root, name), v, `${name} pinned exactly`)
      assert.equal(installed(ws.root, name), v, `${name} installed`)
    }
    const line = r.stdout.split("\n").find(l => l.includes("install:"))
    assert.ok(line, r.stdout)
    assert.match(line, /@fix\/set@1\.0\.0$/, `the preset last: ${line}`)
    const c = lastCommit(ws.root)
    assert.ok(c.files.includes("package.json") && c.files.includes("package-lock.json"), c.files.join(","))
  })

  test("a member installed at another version is refused before npm, nothing written", () => {
    const ws = offline()
    assert.equal(run(ws.root, ["install", "@fix/a@1.1.0", "--from", REG]).code, 0)
    const h = treeHash(ws.root)
    const r = run(ws.root, ["install", "@fix/set@1.0.0", "--from", REG])
    assert.equal(r.code, 1, r.stdout)
    assert.match(r.stderr, /@fix\/a is installed at 1\.1\.0, not 1\.0\.0/)
    assert.equal(treeHash(ws.root), h)
  })
})

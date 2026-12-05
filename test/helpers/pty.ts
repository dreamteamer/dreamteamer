// A real pseudo-terminal (python3's pty) for a CLI run: stdin and stdout are both TTYs, and each time the
// screen shows a reply's pattern the reply is typed, once. Everything the terminal showed comes back, so a
// test can search it for what must never be drawn. Not on Windows (no pty there).
import { spawnSync } from "node:child_process"

const PTY = `
import json, os, pty, re, select, sys
argv, replies = json.loads(sys.argv[1]), json.loads(sys.argv[2])
pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)
out, sent = b"", [0] * len(replies)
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
    text = out.decode("utf8", "replace")
    for i, (pattern, reply) in enumerate(replies):
        while len(re.findall(pattern, text)) > sent[i]:
            sent[i] += 1
            os.write(fd, (reply + "\\r").encode())
sys.stdout.write(out.decode("utf8", "replace"))
_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status))
`

export const PTY_AVAILABLE = process.platform !== "win32"

/** Run `argv` in a pseudo-terminal; `replies` are `[pattern, text]`, typed each time the pattern appears. */
export function ptyRun(
  argv: string[],
  { cwd, env, replies = [] }: { cwd: string; env: NodeJS.ProcessEnv; replies?: [string, string][] }
): { code: number | null; screen: string; stderr: string } {
  const r = spawnSync("python3", ["-c", PTY, JSON.stringify(argv), JSON.stringify(replies)], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 90_000,
    killSignal: "SIGKILL",
  })
  return { code: r.status, screen: (r.stdout ?? "").replace(/\r\n/g, "\n"), stderr: r.stderr ?? "" }
}

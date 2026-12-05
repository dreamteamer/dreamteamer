// The reporter, because output volume is a feature of a test suite and not a detail.
//
// A green run must be readable in one glance and cost almost nothing to scroll past; a red run must
// print everything needed to fix it WITHOUT a second, more verbose run. Node's built-in reporters sit
// on either side of that: `spec` prints a paragraph per passing test, `dot` prints dots and then no
// summary at all, so "did it pass?" becomes a question about the exit code.
//
// This is ~40 lines and has no dependencies. It yields a dot per test, then one summary line, then
// the full detail of each failure — file, test name, assertion diff.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { inspect } from "node:util"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const FAILED_FILE = join(ROOT, "test", ".tmp", "last-failed.json")
// The seconds each file of THIS run took — what CI uploads per shard and `npm run test:timings` folds into
// scripts/test-timings.json, the weights `--shard` balances on (scripts/test-shards.ts).
const TIMINGS_OUT = join(ROOT, "test", ".tmp", "timings.json")

const GREEN = "\x1b[32m"
const RED = "\x1b[31m"
const DIM = "\x1b[2m"
const OFF = "\x1b[0m"

/** The slice of a node:test reporter event this reporter reads. */
type EventData = {
  file?: string
  line?: number
  name?: string
  message?: string
  skip?: unknown
  todo?: unknown
  details?: { type?: string; error?: unknown }
  duration_ms?: number
}
type ReporterEvent = { type: string; data?: EventData }

export default async function* reporter(source: AsyncIterable<ReporterEvent>): AsyncGenerator<string> {
  let passed = 0
  let skipped = 0
  const failures: EventData[] = []
  let started: number | undefined
  const ran = new Set<string>()
  // the titles of the tests that ran (passed or failed, never skipped) — scripts/run-named.ts reads them.
  // A file none of whose tests matched a --name pattern still reports one test, named by its path: not a test.
  const names: string[] = []
  const titled = (d: EventData): void => {
    if (!d.file || d.name !== relative(ROOT, d.file)) names.push(d.name ?? "")
  }
  // Per file: the seconds its own process reports in its `test:summary` (node:test sends one per file, hooks
  // included). Not arrival times: a concurrent run holds each file's events back to print them in order.
  const seconds = new Map<string, number>()

  for await (const event of source) {
    // `describe` blocks emit pass/fail events too; counting them would inflate the numbers and,
    // worse, report a suite-level failure as a second unexplained failure beside the real one.
    const isSuite = event.data?.details?.type === "suite"
    if (event.data?.file) {
      const rel = relative(ROOT, event.data.file)
      ran.add(rel)
      if (event.type === "test:summary" && typeof event.data.duration_ms === "number")
        seconds.set(rel, event.data.duration_ms / 1000)
    }
    switch (event.type) {
      case "test:start":
        started ??= Date.now()
        break
      case "test:pass":
        if (isSuite) break
        if (event.data.skip || event.data.todo) {
          skipped++
          yield `${DIM}-${OFF}`
          break
        }
        passed++
        titled(event.data)
        yield `${GREEN}.${OFF}`
        break
      case "test:fail":
        if (isSuite) break
        failures.push(event.data)
        titled(event.data)
        yield `${RED}F${OFF}`
        break
      case "test:stderr":
      case "test:stdout":
        // a console.log from inside a test would otherwise land mid-dot-row
        yield `\n${event.data.message}`
        break
    }
  }

  const ms = started ? Date.now() - started : 0
  const total = passed + failures.length + skipped
  yield "\n\n"

  for (const f of failures) {
    const err = f.details?.error as { cause?: unknown } | null | undefined
    const cause: unknown = err?.cause ?? err
    // an object cause may carry a message and the two values; a string cause (node:test sends one) carries neither
    const c =
      cause && typeof cause === "object" ? (cause as { message?: unknown; expected?: unknown; actual?: unknown }) : null
    yield `${RED}✖ ${f.name}${OFF}\n`
    yield `${DIM}  ${f.file ?? ""}${f.line ? `:${f.line}` : ""}${OFF}\n`
    // inspect, not String: a rejected value may be an object with no prototype, and String() on it
    // throws inside the reporter, which kills the whole run with no summary.
    const message = typeof c?.message === "string" ? c.message : inspect(cause ?? "unknown failure")
    yield `${message
      .split("\n")
      .map(l => `  ${l}`)
      .join("\n")}\n`
    // An assertion failure carries the two values; a thrown Error carries a stack instead. The
    // typeof guard is load-bearing: node:test sometimes reports a bare STRING cause ("test failed",
    // e.g. when a file fails to load at all), and `'expected' in aString` throws — which crashed the
    // reporter and hid the real failure behind a TypeError from the reporter itself.
    if (cause && typeof cause === "object" && "expected" in cause && !message.includes("expected")) {
      yield `${DIM}  expected: ${JSON.stringify(cause.expected)}\n  actual:   ${JSON.stringify((cause as { actual?: unknown }).actual)}${OFF}\n`
    }
    yield "\n"
  }

  rememberFailures(ran, new Set(failures.filter(f => f.file).map(f => relative(ROOT, f.file))))
  writeTimings(seconds)
  if (process.env.DT_TEST_NAMES) writeFileSync(process.env.DT_TEST_NAMES, JSON.stringify(names) + "\n")

  const head = failures.length ? `${RED}✖ ${failures.length} failed${OFF}` : `${GREEN}✔ all passed${OFF}`
  yield (
    `${head}  ${DIM}${passed}/${total} passed` +
    `${skipped ? `, ${skipped} skipped` : ""} in ${(ms / 1000).toFixed(1)}s${OFF}\n`
  )
}

function writeTimings(seconds: Map<string, number>): void {
  const out: Record<string, number> = {}
  for (const [f, s] of [...seconds].sort(([a], [b]) => (a < b ? -1 : 1))) out[f] = Math.round(s * 10) / 10
  try {
    mkdirSync(dirname(TIMINGS_OUT), { recursive: true })
    writeFileSync(TIMINGS_OUT, JSON.stringify(out, null, "\t") + "\n")
  } catch {
    /* a read-only checkout still gets its report */
  }
}

// What `npm test -- --failed` reruns, and what `--changed` always includes. A file leaves the list only
// by RUNNING and passing — a narrower run that never touched it keeps it there.
function rememberFailures(ran: Set<string>, failed: Iterable<string>): void {
  let prev: string[] = []
  try {
    prev = JSON.parse(readFileSync(FAILED_FILE, "utf8"))
  } catch {
    /* first run */
  }
  const next = [...new Set([...prev.filter(f => !ran.has(f)), ...failed])].sort()
  try {
    mkdirSync(dirname(FAILED_FILE), { recursive: true })
    writeFileSync(FAILED_FILE, JSON.stringify(next, null, "\t") + "\n")
  } catch {
    /* a read-only checkout still gets its report */
  }
}

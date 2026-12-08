// @synthetic/five-kinds: one unit, `five`, whose own checks and actions back two of its package's
// setup items (the cache's check and action). The rest of its items are probed by the engine, and the
// permission item is the owner's act: the unit has no action for it. Every apply call is appended to
// FIVE_LOG (when set), so a test can prove which actions ran and which never did; every inspect call
// is appended to FIVE_INSPECT_LOG (when set), with the verb that made it.
import fs from "node:fs"
import path from "node:path"

export const apiVersion = 1

const exists = p => {
  try {
    fs.statSync(p)
    return true
  } catch {
    return false
  }
}
const modelOf = ctx => (ctx.env?.FIVE_HOME ? path.resolve(ctx.root, ctx.env.FIVE_HOME, "model.bin") : null)
const tunedOf = ctx => (ctx.env?.FIVE_HOME ? path.resolve(ctx.root, ctx.env.FIVE_HOME, "tuned") : null)

function inspect(ctx) {
  if (ctx.env?.FIVE_INSPECT_LOG) {
    const verb = process.argv.slice(2).find(a => !a.startsWith("-")) ?? "?"
    fs.appendFileSync(ctx.env.FIVE_INSPECT_LOG, `${verb}\n`)
  }
  const model = modelOf(ctx)
  const tuned = tunedOf(ctx)
  return {
    checks: [
      {
        id: "five.model",
        status: model && exists(model) ? "ready" : "missing",
        title: "model",
        detail: model && exists(model) ? "downloaded" : "not downloaded",
        ...(model && exists(model) ? { evidence: { at: fs.statSync(model).mtime.toISOString() } } : {}),
      },
      {
        id: "five.tuned",
        status: tuned && exists(tuned) ? "configured" : "missing",
        title: "tuning",
        detail: tuned && exists(tuned) ? "tuned" : "not tuned",
      },
    ],
  }
}

function plan(ctx) {
  const model = modelOf(ctx)
  const tuned = tunedOf(ctx)
  const home = model ? {} : { state: "blocked", reason: "FIVE_HOME is unset" }
  return {
    actions: [
      {
        id: "fetch-model",
        title: "download the model",
        effects: [{ kind: "download", detail: "model.bin into FIVE_HOME (synthetic, 12 bytes)" }],
        runBy: "engine",
        state: model && exists(model) ? "done" : "ready",
        ...home,
      },
      {
        id: "tune",
        title: "tune the machine",
        effects: [{ kind: "machine", detail: "a marker file in FIVE_HOME" }],
        runBy: "engine",
        state: tuned && exists(tuned) ? "done" : "ready",
        ...home,
      },
    ],
  }
}

function apply(ctx, action) {
  if (ctx.env?.FIVE_LOG) fs.appendFileSync(ctx.env.FIVE_LOG, `${action.id}\n`)
  if (action.id === "fetch-model") {
    fs.mkdirSync(path.dirname(modelOf(ctx)), { recursive: true })
    fs.writeFileSync(modelOf(ctx), "synthetic-12")
    return { ok: true, changed: [modelOf(ctx)] }
  }
  if (action.id === "tune") {
    fs.mkdirSync(path.dirname(tunedOf(ctx)), { recursive: true })
    fs.writeFileSync(tunedOf(ctx), "")
    return { ok: true, changed: [tunedOf(ctx)] }
  }
  return { ok: false, message: `no action ${action.id}` }
}

export default () => ({ setup: [{ id: "five", version: 1, inputs: [], inspect, plan, apply }] })

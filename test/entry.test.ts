import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, expect, it, vi } from "vitest"
import entry from "../src/server/index"
import { createFixtureDb } from "./fixture-db"
import { NOW } from "./rows"

// setup with a context that captures the registered handlers; the context of
// the call records every error it is given.
const handlers: Record<string, (input: unknown, context: unknown) => Promise<unknown>> = {}
await entry.setup({ rpc: { register: async (_d: unknown, h: typeof handlers) => Object.assign(handlers, h) } } as never)
const errors: { code: string; message: string; data: unknown }[] = []
const context = { error(code: string, message: string, data: unknown) { errors.push({ code, message, data }) } }
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

it("answers db_not_found from the report handler without a database", async () => {
  const prev = process.env.OPENCODE_DB
  process.env.OPENCODE_DB = "/nonexistent/usage-lens-entry.db"
  try { await handlers.report({ period: "7d" }, context) }
  finally { if (prev === undefined) delete process.env.OPENCODE_DB; else process.env.OPENCODE_DB = prev }
  expect(errors).toEqual([{ code: "db_not_found", message: "OpenCode database not found: set OPENCODE_DB", data: {} }])
})

it("registers report, and no other method", () => {
  expect(Object.keys(handlers).sort()).toEqual(["report"])
})

it("passes the period and the session id through to the report", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(dir)
  const path = join(dir, "opencode.db"); createFixtureDb(path)
  const prev = process.env.OPENCODE_DB
  process.env.OPENCODE_DB = path
  try {
    const r = await handlers.report({ period: "all", sessionId: "ses_c1" }, context) as { period: string; session?: { id: string } }
    expect(r.period).toBe("all")
    expect(r.session?.id).toBe("ses_r1")                              // the child climbs to its root
  } finally { if (prev === undefined) delete process.env.OPENCODE_DB; else process.env.OPENCODE_DB = prev }
})

const model = { providerID: "prov", id: "glm-5.4", modelID: "glm-5.4", cost: [{ input: 1, output: 2, cache: { read: 0.1, write: 1 } }] }

it("prices the report from the model domain it is handed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(dir)
  const path = join(dir, "opencode.db"); createFixtureDb(path)
  // The fixture speaks of 2023-11 and the service takes Date.now when it is
  // built: the clock is pinned before setup so the report covers the fixture.
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW)
  const mine: typeof handlers = {}
  await entry.setup({ rpc: { register: async (_d: unknown, h: typeof mine) => Object.assign(mine, h) }, model: { list: async () => ({ data: [model] }) } } as never)
  const prev = process.env.OPENCODE_DB
  process.env.OPENCODE_DB = path
  try {
    const r = (await mine.report({ period: "7d" }, context)) as { totals: { cost: { usd: number; unpriced: number } } }
    expect(r.totals.cost.usd).toBeCloseTo(0.01473, 10)
    expect(r.totals.cost.unpriced).toBe(12_520)
  } finally { vi.useRealTimers(); if (prev === undefined) delete process.env.OPENCODE_DB; else process.env.OPENCODE_DB = prev }
})

it("prices a subscription at its maker, read from every provider, active or not", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(dir)
  const path = join(dir, "opencode.db"); createFixtureDb(path)
  // The steps of the fixture then speak of `prov-plan`, a subscription: its catalog is the plan alone.
  const db = new DatabaseSync(path)
  db.prepare("update session_message set data = json_set(data, '$.model.providerID', 'prov-plan') where json_extract(data, '$.model.providerID') = 'prov'").run()
  db.close()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW)
  const mine: typeof handlers = {}
  const plan = { providerID: "prov-plan", id: "glm-5.4", modelID: "glm-5.4", cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }] }
  const maker = { id: "glm-5.4", modelID: "glm-5.4", cost: [{ input: 1, output: 2, cache: { read: 0.1, write: 1 } }] }
  // As the host does: the transform only registers the callback, a read of the providers applies it.
  let apply: ((e: unknown) => void) | undefined; let reads = 0
  const ctx = {
    rpc: { register: async (_d: unknown, h: typeof mine) => Object.assign(mine, h) },
    model: { list: async () => ({ data: [plan] }) },
    provider: {
      transform: async (cb: (e: unknown) => void) => { apply = cb; return { dispose: async () => {} } },
      list: async () => { reads++; apply?.({ list: () => [{ provider: { id: "prov" }, models: new Map([["glm-5.4", maker]]) }] }); return [] },
    },
  }
  await entry.setup(ctx as never)
  const prev = process.env.OPENCODE_DB
  process.env.OPENCODE_DB = path
  try {
    const r = (await mine.report({ period: "7d" }, context)) as { totals: { cost: { usd: number; unpriced: number } } }
    expect(r.totals.cost.usd).toBeCloseTo(0.01473, 10)                 // the figure of the test above: the price of the maker
    expect(r.totals.cost.unpriced).toBe(12_520)
    // The second report makes no new read: the definitions are filled.
    await mine.report({ period: "7d" }, context)
    expect(reads).toBe(1)
    // Without the domain of the providers, the plan shows no price.
    const bare: typeof handlers = {}
    await entry.setup({ rpc: { register: async (_d: unknown, h: typeof bare) => Object.assign(bare, h) }, model: { list: async () => ({ data: [plan] }) } } as never)
    const r2 = (await bare.report({ period: "7d" }, context)) as { totals: { cost: { usd: number; unpriced: number } } }
    expect(r2.totals.cost.usd).toBe(0)
    expect(r2.totals.cost.unpriced).toBeGreaterThan(0)
  } finally { vi.useRealTimers(); if (prev === undefined) delete process.env.OPENCODE_DB; else process.env.OPENCODE_DB = prev }
})

it("carries prices false from the options of the plugin", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(dir)
  const path = join(dir, "opencode.db"); createFixtureDb(path)
  const mine: typeof handlers = {}
  let calls = 0
  await entry.setup({ rpc: { register: async (_d: unknown, h: typeof mine) => Object.assign(mine, h) }, model: { list: async () => { calls++; return { data: [model] } } }, options: { prices: false } } as never)
  const prev = process.env.OPENCODE_DB
  process.env.OPENCODE_DB = path
  try {
    const r = (await mine.report({ period: "7d" }, context)) as { totals: Record<string, unknown> }
    expect(calls).toBe(0)
    expect(r.totals).not.toHaveProperty("cost")
  } finally { if (prev === undefined) delete process.env.OPENCODE_DB; else process.env.OPENCODE_DB = prev }
})
it("reads the target of the standing band from the options of the plugin; anything but a number above zero is 10 000", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(dir)
  const path = join(dir, "opencode.db"); createFixtureDb(path)
  const prev = process.env.OPENCODE_DB
  process.env.OPENCODE_DB = path
  try {
    for (const [options, target] of [[undefined, 10_000], [{}, 10_000], [{ standing: { target: 5_000 } }, 5_000], [{ standing: { target: -1 } }, 10_000], [{ standing: { target: 0 } }, 10_000], [{ standing: { target: Number.POSITIVE_INFINITY } }, 10_000], [{ standing: { target: "5k" } }, 10_000], [{ standing: "5k" }, 10_000], [{ standing: { target: { tokens: 5_000 } } }, 10_000]] as const) {
      const mine: typeof handlers = {}
      await entry.setup({ rpc: { register: async (_d: unknown, h: typeof mine) => Object.assign(mine, h) }, options } as never)
      const r = (await mine.report({ period: "7d" }, context)) as { standing: { target: number } }
      expect([options, r.standing.target]).toEqual([options, target])
    }
  } finally { if (prev === undefined) delete process.env.OPENCODE_DB; else process.env.OPENCODE_DB = prev }
})
it("says the price list did not answer without a model domain", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(dir)
  const path = join(dir, "opencode.db"); createFixtureDb(path)
  const mine: typeof handlers = {}
  await entry.setup({ rpc: { register: async (_d: unknown, h: typeof mine) => Object.assign(mine, h) } } as never)
  const prev = process.env.OPENCODE_DB
  process.env.OPENCODE_DB = path
  try {
    const r = (await mine.report({ period: "7d" }, context)) as { totals: { cost: unknown } }
    expect(r.totals.cost).toEqual({ unavailable: true })
  } finally { if (prev === undefined) delete process.env.OPENCODE_DB; else process.env.OPENCODE_DB = prev }
})

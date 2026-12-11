import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import entry from "../src/server/index"
import { createFixtureDb } from "./fixture-db"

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

it("answers standing_unavailable from the standing handler", async () => {
  errors.length = 0
  await handlers.standing(undefined, context)
  expect(errors).toEqual([{ code: "standing_unavailable", message: "The standing cost arrives in week 2", data: {} }])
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

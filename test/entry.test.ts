import { expect, it } from "vitest"
import entry from "../src/server/index"

// setup with a context that captures the registered handlers; the context of
// the call records every error it is given.
const handlers: Record<string, (input: unknown, context: unknown) => Promise<unknown>> = {}
await entry.setup({ rpc: { register: async (_d: unknown, h: typeof handlers) => Object.assign(handlers, h) } } as never)
const errors: { code: string; message: string; data: unknown }[] = []
const context = { error(code: string, message: string, data: unknown) { errors.push({ code, message, data }) } }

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

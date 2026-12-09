import { expect, it } from "vitest"
import { PERIODS, PERIOD_MS, RPC_ID, rpcDefinition } from "../src/shared/contract"
it("declares the three periods", () => {
  expect(PERIODS).toEqual(["24h", "7d", "30d"])
  expect(PERIOD_MS["24h"]).toBe(86_400_000)
  expect(PERIOD_MS["7d"]).toBe(604_800_000)
  expect(PERIOD_MS["30d"]).toBe(2_592_000_000)
})
it("declares the RPC definition", () => {
  expect(RPC_ID).toBe("usage-lens")
  expect(rpcDefinition.id).toBe("usage-lens")
  expect(Object.keys(rpcDefinition.methods)).toEqual(["report", "summary", "standing"])
  expect(rpcDefinition.methods.report.errors).toHaveProperty("db_not_found")
  expect(rpcDefinition.methods.report.errors).toHaveProperty("too_slow")
  expect(rpcDefinition.methods.standing.errors).toHaveProperty("standing_unavailable")
  expect(rpcDefinition.methods.report.input).toMatchObject({ type: "object", required: ["period"] })
})

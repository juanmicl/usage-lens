import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import { createFixtureDb } from "./fixture-db"
import { H, NOW, T0 } from "./rows"
import { BUDGET_MS, PRICE_WAIT_MS, ServiceError, createService } from "../src/server/service"
import type { SourceRow } from "../src/shared/contract"
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
function env() {
  const dir = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(dir)
  const path = join(dir, "opencode.db"); createFixtureDb(path)
  return { OPENCODE_DB: path }
}
const code = (e: unknown) => (e as ServiceError).code
it("answers a report from the database", async () => {
  const s = createService({ env: env(), clock: () => 0, now: () => NOW })
  const r = await s.report("7d")
  expect(r.totals.steps).toBe(12)
  expect(r.generatedAt).toBeGreaterThan(0)
  expect((r.sources as unknown[]).length).toBe(5)
  expect(JSON.parse(JSON.stringify(r))).toStrictEqual(r)              // nothing on the wire is NaN or undefined
})
it("answers a report without a clock: the default works detached", async () => {
  const s = createService({ env: env(), now: () => NOW })
  const r = await s.report("7d")
  expect(r.totals.steps).toBe(12)
})
it("answers a report scoped to a session, asked by root or by child", async () => {
  const s = createService({ env: env(), clock: () => 0, now: () => NOW })
  const root = await s.report("7d", "ses_r1")
  expect(root.session).toEqual({ id: "ses_r1", title: "Root one", project: "alpha", projectId: "p1" })
  expect(root.totals.steps).toBe(8)                                   // the root and its sub-agent
  expect(root.totals.conversations).toBe(1)
  const child = await s.report("7d", "ses_c1")                        // the child climbs to the root
  expect(child.session?.id).toBe("ses_r1")
  expect(child.totals.steps).toBe(8)
})
it("answers an all-time report of a session from its earliest time", async () => {
  const s = createService({ env: env(), clock: () => 0, now: () => NOW })
  const r = await s.report("all", "ses_r1")
  expect(r.period).toBe("all")
  expect(r.from).toBe(T0 + H)                                         // ses_r1's timeCreated, the tree's earliest
  expect(r.to - r.from).toBe(NOW - (T0 + H))
  expect(r.totals.steps).toBe(8)
})
it("falls back to the last 24 hours when all is asked without a session", async () => {
  const s = createService({ env: env(), clock: () => 0, now: () => NOW })
  const r = await s.report("all")
  expect(r.period).toBe("24h")
  expect(r.to - r.from).toBe(86_400_000)
  expect(r.totals.steps).toBe(1)
  expect("session" in r).toBe(false)
})
it("fails clearly without a database", async () => {
  await expect(createService({ env: { OPENCODE_DB: "/nonexistent/opencode.db" }, clock: () => 0, now: () => NOW }).report("7d")).rejects.toSatisfy((e) => code(e) === "db_not_found")
})
it("fails clearly when the schema changed", async () => {
  const e = env()
  const { DatabaseSync } = await import("node:sqlite"); const w = new DatabaseSync(e.OPENCODE_DB); w.exec("alter table session_v2 drop column parent_id"); w.close()
  const err = await createService({ env: e, clock: () => 0, now: () => NOW }).report("7d").catch((x) => x)
  expect(code(err)).toBe("db_schema_changed"); expect((err as Error).message).toContain("session_v2.parent_id")
})
it("fails clearly when the file is not a database", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(dir)
  const e = { OPENCODE_DB: join(dir, "opencode.db") }
  writeFileSync(e.OPENCODE_DB, "plain text, not sqlite")
  const err = await createService({ env: e, clock: () => 0, now: () => NOW }).report("7d").catch((x) => x)
  expect(code(err)).toBe("db_schema_changed"); expect((err as Error).message).toContain("The OpenCode database cannot be read:")
})
it("gives up past the budget", async () => {
  let t = 0
  const s = createService({ env: env(), clock: () => (t += BUDGET_MS + 1), now: () => NOW })
  await expect(s.report("7d")).rejects.toSatisfy((e) => code(e) === "too_slow")
})
it("marks the sources not computed when the items were skipped inside the budget", async () => {
  const times = [0, 3_000, 4_000]
  const s = createService({ env: env(), clock: () => times.shift() ?? 9_999, now: () => NOW })
  const r = await s.report("7d")
  expect(r.sources).toEqual({ truncated: true })
  const rules = r.recommendations.map((x) => x.rule)
  for (const gone of ["shell-output", "subagent-reports", "unused-skill"]) expect(rules).not.toContain(gone)
})
it("answers an empty list of sources as a fact inside the budget", async () => {
  const s = createService({ env: env(), clock: () => 0, now: () => NOW })
  const r = await s.report("24h")
  expect(r.sources).toEqual([])
})
it("truncates the sources when only they exceed the budget", async () => {
  const times = [0, 1_000, 6_001]
  const s = createService({ env: env(), clock: () => times.shift() ?? 9_999, now: () => NOW })
  const r = await s.report("7d")
  expect(r.sources).toEqual({ truncated: true })
  expect(r.recommendations.map((x) => x.rule)).toEqual(["long-conversation"])
})
const catalog = [
  { providerID: "prov", id: "glm-5.4", modelID: "glm-5.4", cost: [{ input: 1, output: 2, cache: { read: 0.1, write: 1 } }] },
  { providerID: "prov", id: "glm-5.3-flash", modelID: "glm-5.3-flash", cost: [{ input: 0.5, output: 1, cache: { read: 0.05, write: 0.5 } }] },
]
const usd = (c: unknown) => (c as { usd: number }).usd
it("prices the report from the catalog it is given", async () => {
  const r = await createService({ env: env(), clock: () => 0, now: () => NOW, catalog: async () => catalog }).report("7d")
  expect(r.totals.cost).toMatchObject({ unpriced: 9_000 })
  expect(usd(r.totals.cost)).toBeCloseTo(0.01665, 10)
  expect(r.byAgent[0].cost).toBeCloseTo(0.01593, 10)
  expect(JSON.parse(JSON.stringify(r))).toStrictEqual(r)
})
it("reads a catalog whose models carry no cost as one that answered", async () => {
  const r = await createService({ env: env(), clock: () => 0, now: () => NOW, catalog: async () => [{ providerID: "prov", id: "glm-5.4", modelID: "glm-5.4" }] }).report("7d")
  expect(r.totals.cost).toEqual({ usd: 0, unpriced: 27_140 })   // not { unavailable: true }
})
it("answers the report without a cost when the price list does not answer", async () => {
  const answers = [async () => { throw new Error("down") }, async () => [], async () => "not a catalog"]
  for (const answer of answers) {
    const r = await createService({ env: env(), clock: () => 0, now: () => NOW, catalog: answer }).report("7d")
    expect(r.totals.steps).toBe(12)
    expect(r.totals.cost).toEqual({ unavailable: true })
    expect(r.byAgent[0]).not.toHaveProperty("cost")
    expect((r.sources as SourceRow[]).every((s) => s.cost === undefined)).toBe(true)
  }
})
it("answers without a cost when the price list does not answer, whatever the providers sell", async () => {
  const sellers = () => [{ providerID: "zai", id: "glm-5.4", modelID: "glm-5.4", cost: [{ input: 1, output: 2, cache: { read: 0.1, write: 1 } }] }]
  for (const answer of [async () => { throw new Error("down") }, async () => [], async () => "not a catalog"]) {
    const r = await createService({ env: env(), clock: () => 0, now: () => NOW, catalog: answer, sellers }).report("7d")
    expect(r.totals.cost).toEqual({ unavailable: true })
    expect(r.byAgent[0]).not.toHaveProperty("cost")
  }
})
it("answers with the prices of the catalog when the providers cannot be read", async () => {
  const r = await createService({ env: env(), clock: () => 0, now: () => NOW, catalog: async () => catalog, sellers: () => { throw new Error("boom") } }).report("7d")
  expect(r.totals.cost).not.toEqual({ unavailable: true })  // the catalog answered: the gate is not for it
  expect(r.byAgent[0]).toHaveProperty("cost")
})
it("gives up on the price list at its cap, and keeps the report whole", async () => {
  const t0 = performance.now()
  const r = await createService({ env: env(), clock: () => (performance.now() - t0) * 10, now: () => NOW, catalog: () => new Promise<unknown>(() => {}), priceWaitMs: 300 }).report("7d")
  expect(r.totals.cost).toEqual({ unavailable: true })
  expect(r.sources).toHaveLength(5)
  expect(PRICE_WAIT_MS).toBe(2_000)
})
it("makes no call to the catalog with the prices off", async () => {
  let calls = 0
  const r = await createService({ env: env(), clock: () => 0, now: () => NOW, catalog: async () => { calls++; return catalog }, prices: false }).report("7d")
  expect(calls).toBe(0)
  expect(r.totals).not.toHaveProperty("cost")
  expect(r.totals.steps).toBe(12)
})
it("has no price to give without a catalog", async () => {
  const r = await createService({ env: env(), clock: () => 0, now: () => NOW }).report("7d")
  expect(r.totals.cost).toEqual({ unavailable: true })
})
it("carries the target of the standing band from its dependency, 10 000 by default", async () => {
  expect((await createService({ env: env(), clock: () => 0, now: () => NOW }).report("7d")).standing.target).toBe(10_000)
  expect((await createService({ env: env(), clock: () => 0, now: () => NOW, standingTarget: 5_000 }).report("7d")).standing.target).toBe(5_000)
})

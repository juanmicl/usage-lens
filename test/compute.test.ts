import { describe, expect, it } from "vitest"
import { compute, type Rows } from "../src/shared/compute"
import type { SourceRow } from "../src/shared/contract"
import { priceIndex } from "../src/shared/price"
import { FROM, H, M, NOW, T0, TO, fixtureRows, step } from "./rows"
const sum = (t: { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number }) => t.input + t.output + t.reasoning + t.cacheRead + t.cacheWrite
describe("compute: totals and shares", () => {
  const r = compute(fixtureRows(), "7d", NOW, { sources: false })
  it("takes the period from now", () => { expect(r.from).toBe(FROM); expect(r.to).toBe(TO); expect(r.generatedAt).toBe(NOW) })
  it("sums the twelve steps", () => {
    expect(r.totals.steps).toBe(12)
    expect(r.totals.tokens).toEqual({ input: 24_810, output: 1_330, reasoning: 0, cacheRead: 1_000, cacheWrite: 0 })
    expect(r.totals.conversations).toBe(3)
    expect(r.totals.subagents).toBe(1)
  })
  it("counts the last five hours and their rate", () => { expect(r.totals.last5h).toEqual({ tokens: 120, perHour: 24 }) })
  it("splits by agent, largest first, shares adding to one", () => {
    expect(r.byAgent.map((a) => a.key)).toEqual(["orchestrator", "old-agent", "fixer"])
    expect(r.byAgent[0]).toMatchObject({ sessions: 2, steps: 9, tokens: { input: 14_610, output: 1_210, cacheRead: 1_000 } })
    expect(r.byAgent[0].share).toBeCloseTo(16_820 / 27_140, 6)
    expect(r.byAgent.reduce((s, a) => s + a.share, 0)).toBeCloseTo(1, 6)
  })
  it("splits by model with its variant", () => {
    expect(r.byModel.map((m) => [m.key, m.sessions, m.steps, sum(m.tokens)])).toEqual([
      ["glm-5.4#max", 1, 6, 14_620], ["old#max", 1, 1, 9_000], ["glm-5.3-flash", 2, 5, 3_520]])
  })
  it("names, on each row, the session of the key with the most steps", () => {
    expect(r.byAgent.map((a) => [a.key, a.sample])).toEqual([["orchestrator", "ses_r1"], ["old-agent", "ses_old"], ["fixer", "ses_c1"]])
    expect(r.byModel.map((a) => a.sample)).toEqual(["ses_r1", "ses_old", "ses_r2"])
  })
  it("takes the smallest id between two sessions of a key with the same steps, in either order of the steps", () => {
    const rows = fixtureRows()
    rows.steps = [step("ses_a", 1, "x", 10, 0, M.main), step("ses_a", 2, "x", 10, 0, M.main), step("ses_b", 3, "x", 10, 0, M.main), step("ses_b", 4, "x", 10, 0, M.main)]
    expect(compute(rows, "7d", NOW, { sources: false }).byAgent[0].sample).toBe("ses_a")
    // The same two sessions, listed the other way round: neither "first wins" nor "last wins" may pass both.
    rows.steps = [step("ses_b", 1, "x", 10, 0, M.main), step("ses_b", 2, "x", 10, 0, M.main), step("ses_a", 3, "x", 10, 0, M.main), step("ses_a", 4, "x", 10, 0, M.main)]
    expect(compute(rows, "7d", NOW, { sources: false }).byAgent[0].sample).toBe("ses_a")
  })
  it("carries the target of the cut in the report, 10 000 unless told otherwise", () => {
    expect(r.standing).toEqual({ target: 10_000 })
    expect(compute(fixtureRows(), "7d", NOW, { sources: false, standingTarget: 5_000 }).standing).toEqual({ target: 5_000 })
  })
})
describe("compute: conversations and fixed cost", () => {
  const r = compute(fixtureRows(), "7d", NOW, { sources: false })
  it("gives each root the tokens of its whole tree", () => {
    expect(r.conversations.map((c) => [c.title, c.project, c.sessions, c.tokens && sum(c.tokens)])).toEqual([
      ["Root one", "alpha", 2, 15_940], ["Old root", "alpha", 1, 9_000], ["Root two", "beta", 1, 2_200]])
    expect(r.conversations[0].agents).toEqual(["fixer", "orchestrator"])
    expect(r.conversations[0].projectId).toBe("p1")
    expect(r.conversations[0].id).toBe("ses_r1")
  })
  it("takes the fixed cost only from sessions created in the period", () => {
    expect(r.fixedCost).toEqual([{ agent: "fixer", median: 500, samples: 1 }, { agent: "orchestrator", median: 720, samples: 2 }])
  })
  it("counts the whole context of the first step as the fixed cost", () => {
    const rows = fixtureRows()
    rows.sessions.push({ id: "ses_f", parentId: null, projectId: "p1", agent: "new-agent", title: "F", timeCreated: T0 + H, timeUpdated: T0 + H })
    rows.steps.push({ sessionId: "ses_f", time: T0 + H, agent: "new-agent", model: M.main, provider: "prov", tokens: { input: 100, output: 0, reasoning: 0, cacheRead: 400, cacheWrite: 500 } })
    const r = compute(rows, "7d", NOW, { sources: false })
    expect(r.fixedCost).toEqual([
      { agent: "fixer", median: 500, samples: 1 },
      { agent: "new-agent", median: 1000, samples: 1 },
      { agent: "orchestrator", median: 720, samples: 2 },
    ])
  })
  it("returns at most five conversations", () => {
    const rows = fixtureRows()
    for (let i = 0; i < 7; i++) {
      rows.sessions.push({ id: `ses_x${i}`, parentId: null, projectId: "p2", agent: "orchestrator", title: `X${i}`, timeCreated: T0 + H, timeUpdated: T0 + H })
      rows.steps.push(step(`ses_x${i}`, 1, "orchestrator", 100 + i, 0, M.flash))
    }
    expect(compute(rows, "7d", NOW, { sources: false }).conversations).toHaveLength(5)
  })
})
describe("compute: edges", () => {
  it("gives zeros for a period without steps", () => {
    const r = compute({ sessions: [], steps: [], items: [], compactions: [], projectName: () => "?" }, "24h", NOW, { sources: true })
    expect(r.totals).toEqual({ tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, steps: 0, conversations: 0, subagents: 0, last5h: { tokens: 0, perHour: 0 } })
    expect(r.byAgent).toEqual([]); expect(r.conversations).toEqual([]); expect(r.sources).toEqual([]); expect(r.recommendations).toEqual([])
  })
  it("makes a session its own root when a parent is missing or the parents cycle", () => {
    const rows: Rows = { sessions: [
      { id: "a", parentId: "gone", projectId: "p", agent: "x", title: "A", timeCreated: null, timeUpdated: null },
      { id: "b", parentId: "c", projectId: "p", agent: "x", title: "B", timeCreated: null, timeUpdated: null },
      { id: "c", parentId: "b", projectId: "p", agent: "x", title: "C", timeCreated: null, timeUpdated: null } ],
      steps: [step("a", 1, "x", 100, 0, M.main), step("b", 1, "x", 100, 0, M.main), step("c", 1, "x", 100, 0, M.main)],
      items: [], compactions: [], projectName: () => "p" }
    const r = compute(rows, "7d", NOW, { sources: false })
    expect(r.totals.conversations).toBe(3); expect(r.totals.subagents).toBe(2)   // b and c have a parent that exists
    expect(r.conversations.map((c) => c.id).sort()).toEqual(["a", "b", "c"])
  })
  it("gives each member of a cycle its own conversation", () => {
    const rows: Rows = { sessions: [
      { id: "b", parentId: "c", projectId: "p", agent: "yb", title: "B", timeCreated: null, timeUpdated: null },
      { id: "c", parentId: "b", projectId: "p", agent: "yc", title: "C", timeCreated: null, timeUpdated: null } ],
      steps: [step("b", 1, "yb", 100, 0, M.main), step("c", 1, "yc", 900, 0, M.main)],
      items: [], compactions: [], projectName: () => "p" }
    const r = compute(rows, "7d", NOW, { sources: false })
    expect(r.conversations.map((c) => [c.id, c.agents, c.tokens && sum(c.tokens)])).toEqual([
      ["c", ["yc"], 900], ["b", ["yb"], 100]])
  })
  it("gives a zero share, not NaN, when the only step has every counter at 0", () => {
    const rows: Rows = {
      sessions: [{ id: "s", parentId: null, projectId: "p", agent: "x", title: "S", timeCreated: null, timeUpdated: null }],
      steps: [{ sessionId: "s", time: T0, agent: "x", model: M.main, provider: "prov", tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 } }],
      items: [], compactions: [], projectName: () => "p",
    }
    const r = compute(rows, "7d", NOW, { sources: false })
    expect(r.byAgent.map((a) => [a.key, a.share])).toEqual([["x", 0]])
    expect(r.byModel.map((m) => [m.key, m.share])).toEqual([[M.main, 0]])
    expect(r.conversations.map((c) => [c.id, c.share, c.tokens])).toEqual([
      ["s", 0, { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }]])
  })
})
describe("compute: sources", () => {
  it("charges each insertion its growth and its later re-reads", () => {
    const r = compute(fixtureRows(), "7d", NOW, { sources: true })
    expect(r.sources).toEqual([
      { key: "shell", count: 2, growth: 780, downstream: 1380 },
      { key: "subagent result", count: 1, growth: 800, downstream: 800 },
      { key: "read", count: 1, growth: 300, downstream: 600 },
      { key: "prompt", count: 1, growth: 200, downstream: 0 },
      { key: "skill", count: 1, growth: 150, downstream: 0 },
    ])
  })
  it("skips sources when asked", () => {
    expect(compute(fixtureRows(), "7d", NOW, { sources: false }).sources).toEqual([])
  })
  it("never charges a negative growth", () => {
    const rows = fixtureRows()
    rows.compactions = []                                           // the context shrinks with no compaction row
    const r = compute(rows, "7d", NOW, { sources: true })
    for (const s of r.sources as { growth: number; downstream: number }[]) { expect(s.growth).toBeGreaterThanOrEqual(0); expect(s.downstream).toBeGreaterThanOrEqual(0) }
    expect((r.sources as { key: string }[]).map((s) => s.key)).not.toContain("undefined")
  })
  it("attributes a shrinking context to nothing", () => {
    const rows: Rows = {
      sessions: [{ id: "s", parentId: null, projectId: "p", agent: "x", title: "S", timeCreated: null, timeUpdated: null }],
      steps: [step("s", 1, "x", 1000, 100, M.main), step("s", 2, "x", 200, 0, M.main)],
      items: [{ sessionId: "s", time: T0 + 1.5 * H, kind: "prompt", name: "", size: 50 }],
      compactions: [], projectName: () => "p",
    }
    expect(compute(rows, "7d", NOW, { sources: true }).sources).toEqual([])
  })
  it("leaves the reasoning of the previous step out of the growth", () => {
    const rows: Rows = {
      sessions: [{ id: "s", parentId: null, projectId: "p", agent: "x", title: "S", timeCreated: null, timeUpdated: null }],
      steps: [
        { sessionId: "s", time: T0 + H, agent: "x", model: M.main, provider: "prov", tokens: { input: 1000, output: 100, reasoning: 500, cacheRead: 0, cacheWrite: 0 } },
        { sessionId: "s", time: T0 + 2 * H, agent: "x", model: M.main, provider: "prov", tokens: { input: 1900, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 } },
      ],
      items: [{ sessionId: "s", time: T0 + 1.5 * H, kind: "prompt", name: "", size: 300 }],
      compactions: [], projectName: () => "p",
    }
    expect(compute(rows, "7d", NOW, { sources: true }).sources).toEqual([{ key: "prompt", count: 1, growth: 300, downstream: 0 }])
  })
  it("charges only the half-open windows between chain steps", () => {
    const rows: Rows = {
      sessions: [{ id: "s", parentId: null, projectId: "p", agent: "x", title: "S", timeCreated: null, timeUpdated: null }],
      steps: [
        { sessionId: "s", time: 10, agent: "x", model: M.main, provider: "prov", tokens: { input: 1000, output: 100, reasoning: 0, cacheRead: 0, cacheWrite: 0 } },
        { sessionId: "s", time: 20, agent: "x", model: M.main, provider: "prov", tokens: { input: 1500, output: 50, reasoning: 0, cacheRead: 0, cacheWrite: 0 } },
        { sessionId: "s", time: 30, agent: "x", model: M.main, provider: "prov", tokens: { input: 2600, output: 100, reasoning: 0, cacheRead: 0, cacheWrite: 0 } },
        { sessionId: "s", time: 40, agent: "x", model: M.main, provider: "prov", tokens: { input: 3000, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 } },
      ],
      items: [
        { sessionId: "s", time: 10, kind: "notice", name: "", size: 50 },
        { sessionId: "s", time: 15, kind: "tool", name: "shell", size: 50 },
        { sessionId: "s", time: 20, kind: "tool", name: "read", size: 50 },
        { sessionId: "s", time: 25, kind: "prompt", name: "", size: 100 },
        { sessionId: "s", time: 30, kind: "tool", name: "shell", size: 200 },
        { sessionId: "s", time: 34, kind: "subagent-result", name: "", size: 50 },
        { sessionId: "s", time: 35, kind: "notice", name: "", size: 50 },
        { sessionId: "s", time: 37, kind: "tool", name: "grep", size: 50 },
        { sessionId: "s", time: 40, kind: "tool", name: "read", size: 50 },
        { sessionId: "s", time: 45, kind: "prompt", name: "", size: 50 },
      ],
      compactions: [{ sessionId: "s", time: 20 }, { sessionId: "s", time: 35 }],
      projectName: () => "p",
    }
    expect(compute(rows, "7d", NOW, { sources: true }).sources).toEqual([
      { key: "prompt", count: 1, growth: 350, downstream: 0 },
      { key: "shell", count: 1, growth: 700, downstream: 0 },
    ])
  })
  it("counts the cache reads of a step as its context", () => {
    const rows: Rows = {
      sessions: [{ id: "s", parentId: null, projectId: "p", agent: "x", title: "S", timeCreated: null, timeUpdated: null }],
      steps: [step("s", 1, "x", 1000, 0, M.main), step("s", 2, "x", 1100, 0, M.main, 1000)],
      items: [{ sessionId: "s", time: T0 + 1.5 * H, kind: "notice", name: "", size: 50 }],
      compactions: [], projectName: () => "p",
    }
    expect(compute(rows, "7d", NOW, { sources: true }).sources).toEqual([{ key: "notice", count: 1, growth: 100, downstream: 0 }])
  })
  it("attributes when the period stays under the pair bound", () => {
    const rows: Rows = {
      sessions: [{ id: "s", parentId: null, projectId: "p", agent: "x", title: "S", timeCreated: null, timeUpdated: null }],
      steps: [step("s", 1, "x", 1000, 0, M.main), step("s", 2, "x", 1500, 0, M.main)],
      items: [{ sessionId: "s", time: T0 + 1.5 * H, kind: "tool", name: "shell", size: 50 }],
      compactions: [], projectName: () => "p",
    }
    expect(compute(rows, "7d", NOW, { sources: true }).sources).toEqual([{ key: "shell", count: 1, growth: 500, downstream: 0 }])
  })
  it("answers the sources truncated past the pair bound, and no rule that needs them", () => {
    const rows: Rows = {
      sessions: [{ id: "s", parentId: null, projectId: "p", agent: "x", title: "S", timeCreated: null, timeUpdated: null }],
      steps: [], items: [], compactions: [], projectName: () => "p",
    }
    for (let i = 0; i < 10_000; i++) rows.steps.push(step("s", i * 0.001, "x", 1000 + i, 0, M.main))
    for (let i = 0; i < 4_001; i++) rows.items.push({ sessionId: "s", time: T0 + i * 0.0005 * H, kind: "tool", name: "shell", size: 10 })
    const r = compute(rows, "7d", NOW, { sources: true })          // 10 000 × 4 001 pairs: just over 40 000 000
    expect(r.sources).toEqual({ truncated: true })
    const rules = r.recommendations.map((x) => x.rule)
    for (const gone of ["shell-output", "subagent-reports", "unused-skill"]) expect(rules).not.toContain(gone)
  })
})
describe("compute: recommendations", () => {
  it("advises from the figures of the fixture", () => {
    const r = compute(fixtureRows(), "7d", NOW, { sources: true })
    expect(r.recommendations.map((x) => [x.rule, x.percent.toFixed(1)])).toEqual([["long-conversation", "91.9"], ["shell-output", "49.6"], ["subagent-reports", "28.8"]])
  })
  it("advises compaction from the cache reads of the context", () => {
    const rows: Rows = { sessions: [{ id: "s", parentId: null, projectId: "p", agent: "x", title: "S", timeCreated: null, timeUpdated: null }],
      steps: [step("s", 1, "x", 400_100, 0, M.main, 400_000), step("s", 2, "x", 400_100, 0, M.main, 400_000)],
      items: [], compactions: [], projectName: () => "p" }
    expect(compute(rows, "7d", NOW, { sources: true }).recommendations.map((x) => [x.rule, x.percent])).toEqual([["long-context", 100]])
  })
})
describe("compute: all", () => {
  const r = compute(fixtureRows(), "all", NOW, { sources: false })
  it("spans from the earliest step or session creation", () => {
    expect(r.period).toBe("all")
    expect(r.from).toBe(T0 - 120 * H)                                   // ses_old's timeCreated, older than any step
    expect(r.to).toBe(NOW)
  })
  it("counts the fixed cost of every session with a creation time", () => {
    expect(r.fixedCost).toEqual([
      { agent: "fixer", median: 500, samples: 1 },
      { agent: "old-agent", median: 9000, samples: 1 },
      { agent: "orchestrator", median: 720, samples: 2 },
    ])
  })
  it("starts at now when the rows hold no time", () => {
    const rows: Rows = { sessions: [{ id: "s", parentId: null, projectId: "p", agent: "x", title: "S", timeCreated: null, timeUpdated: null }], steps: [], items: [], compactions: [], projectName: () => "p" }
    expect(compute(rows, "all", NOW, { sources: false }).from).toBe(NOW)
  })
  it("carries the session on a session report and no session key on a global one", () => {
    const session = { id: "ses_r1", title: "Root one", project: "alpha", projectId: "p1" }
    const s = compute(fixtureRows(), "all", NOW, { sources: false, session })
    expect(s.session).toEqual(session)
    expect(JSON.parse(JSON.stringify(s))).toStrictEqual(s)              // nothing on the wire is undefined
    expect("session" in compute(fixtureRows(), "7d", NOW, { sources: false })).toBe(false)
  })
})
describe("compute: the cost at list price", () => {
  // The models of the fixture, with prices that keep the arithmetic short; `old#max` has none.
  const prices = priceIndex([
    { provider: "prov", id: "glm-5.4", modelId: "glm-5.4", costs: [{ input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 }] },
    { provider: "prov", id: "glm-5.3-flash", modelId: "glm-5.3-flash", costs: [{ input: 0.5, output: 1, cacheRead: 0.05, cacheWrite: 0.5 }] },
  ])
  it("prices the period, each row and each conversation, and counts the tokens without a price", () => {
    const r = compute(fixtureRows(), "7d", NOW, { sources: false, prices })
    expect(r.totals.cost).toMatchObject({ unpriced: 9_000 })
    expect((r.totals.cost as { usd: number }).usd).toBeCloseTo(0.01665, 10)
    expect(r.byAgent.map((a) => [a.key, a.cost === undefined])).toEqual([["orchestrator", false], ["old-agent", true], ["fixer", false]])
    expect(r.byAgent[0].cost).toBeCloseTo(0.01593, 10)
    expect(r.byAgent[2].cost).toBeCloseTo(0.00072, 10)
    expect(r.byModel.map((m) => [m.key, m.cost === undefined])).toEqual([["glm-5.4#max", false], ["old#max", true], ["glm-5.3-flash", false]])
    expect(r.byModel[0].cost).toBeCloseTo(0.01473, 10)
    expect(r.byModel[2].cost).toBeCloseTo(0.00192, 10)
    expect(r.conversations.map((c) => [c.id, c.cost === undefined])).toEqual([["ses_r1", false], ["ses_old", true], ["ses_r2", false]])
    expect(r.conversations[0].cost).toBeCloseTo(0.01545, 10)
    expect(r.conversations[2].cost).toBeCloseTo(0.0012, 10)
    expect(JSON.parse(JSON.stringify(r))).toStrictEqual(r)
  })
  it("carries no cost at all without a price list", () => {
    const r = compute(fixtureRows(), "7d", NOW, { sources: true })
    expect(r.totals).not.toHaveProperty("cost")
    for (const a of [...r.byAgent, ...r.byModel]) expect(a).not.toHaveProperty("cost")
    for (const c of r.conversations) expect(c).not.toHaveProperty("cost")
    for (const s of r.sources as SourceRow[]) expect(s).not.toHaveProperty("cost")
  })
  it("prices the re-reads of each source at the cache read of the step that re-reads it", () => {
    const r = compute(fixtureRows(), "7d", NOW, { sources: true, prices })
    const costOf = (key: string) => (r.sources as SourceRow[]).find((s) => s.key === key)!.cost
    expect(costOf("shell")).toBeCloseTo(0.000129, 12)       // 600 tokens re-read twice at 0.1, and 180 once at 0.05
    expect(costOf("subagent result")).toBeCloseTo(0.00008, 12)
    expect(costOf("read")).toBeCloseTo(0.00006, 12)
    expect(costOf("prompt")).toBe(0)
    expect(costOf("skill")).toBe(0)
  })
  it("adds nothing for a later step without a price", () => {
    // One insertion, re-read by a step that has a price and by one that has none.
    const rows: Rows = {
      sessions: [{ id: "s", parentId: null, projectId: "p", agent: "x", title: "T", timeCreated: T0, timeUpdated: T0 }],
      steps: [step("s", 1, "x", 1000, 0, M.main), step("s", 2, "x", 2000, 0, M.main), step("s", 3, "x", 3000, 0, M.main), step("s", 4, "x", 4000, 0, M.old)],
      items: [{ sessionId: "s", time: T0 + 1.5 * H, kind: "tool", name: "shell", size: 500 }],
      compactions: [],
      projectName: () => "?",
    }
    const r = compute(rows, "7d", NOW, { sources: true, prices })
    expect(r.sources).toEqual([{ key: "shell", count: 1, growth: 1000, downstream: 2000, cost: 0.0001 }])   // 1000 tokens at 0.1, once: the step at 4 h adds nothing
    expect(r.totals.cost).toMatchObject({ unpriced: 4_000 })
  })
  it("hands the sources no prices when no step of the period has one", () => {
    // The fixture prices only `glm-5.4` and `glm-5.3-flash` under `prov`; a lookup where nothing meets prices no step.
    const r = compute(fixtureRows(), "7d", NOW, { sources: true, prices: () => undefined })
    expect(r.totals.cost).toEqual({ usd: 0, unpriced: 27_140 })
    for (const s of r.sources as SourceRow[]) expect(s).not.toHaveProperty("cost")
  })
  it("a catalog at zero prices nothing: the tokens are counted apart and no row carries a cost", () => {
    const r = compute(fixtureRows(), "7d", NOW, { sources: true, prices: priceIndex([{ provider: "prov", id: "glm-5.4", modelId: "glm-5.4", costs: [{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }] }]) })
    expect(r.totals.cost).toEqual({ usd: 0, unpriced: 27_140 })
    expect(r.byAgent.every((row) => row.cost === undefined)).toBe(true)
    expect(r.byModel.every((row) => row.cost === undefined)).toBe(true)
    expect((r.sources as SourceRow[]).every((row) => row.cost === undefined)).toBe(true)
  })
  it("prices the sample of an agent at the model its sample session used the most, at the base rate", () => {
    const r = compute(fixtureRows(), "7d", NOW, { sources: false, prices })
    expect(r.byAgent.map((a) => [a.key, a.samplePrice])).toEqual([
      ["orchestrator", { model: "glm-5.4#max", input: 1, cacheRead: 0.1 }],
      ["old-agent", undefined],
      ["fixer", { model: "glm-5.3-flash", input: 0.5, cacheRead: 0.05 }],
    ])
    expect(compute(fixtureRows(), "7d", NOW, { sources: false }).byAgent.every((a) => a.samplePrice === undefined)).toBe(true)
    const tiered = priceIndex([{ provider: "prov", id: "glm-5.4", modelId: "glm-5.4", costs: [{ input: 9, output: 9, cacheRead: 0.9, cacheWrite: 9, tierSize: 200_000 }, { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 }] }])
    expect(compute(fixtureRows(), "7d", NOW, { sources: false, prices: tiered }).byAgent[0].samplePrice).toEqual({ model: "glm-5.4#max", input: 1, cacheRead: 0.1 })   // the cost without a tier, whatever the context of the steps
  })
  it("breaks the tie of two models of one sample session by the tokens", () => {
    const rows = fixtureRows()
    rows.steps = [step("ses_r1", 1, "orchestrator", 1000, 100, M.main), step("ses_r1", 2, "orchestrator", 5000, 100, M.flash)]
    expect(compute(rows, "7d", NOW, { sources: false, prices }).byAgent[0].samplePrice).toEqual({ model: "glm-5.3-flash", input: 0.5, cacheRead: 0.05 })
  })
  it("picks the model with the most steps of the sample session, then the most tokens, then the smaller key; one name under two providers is two models; and prices at the base rate whatever the context", () => {
    const catalog = priceIndex([
      { provider: "prov", id: "glm-5.4", modelId: "glm-5.4", costs: [{ input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 }] },
      { provider: "prov", id: "glm-5.3-flash", modelId: "glm-5.3-flash", costs: [{ input: 0.5, output: 1, cacheRead: 0.05, cacheWrite: 0.5 }] },
      { provider: "prov2", id: "glm-5.4", modelId: "glm-5.4", costs: [{ input: 7, output: 7, cacheRead: 0.7, cacheWrite: 7 }] },
    ])
    const pick = (steps: Rows["steps"]) => compute({ ...fixtureRows(), steps }, "7d", NOW, { sources: false, prices: catalog }).byAgent[0].samplePrice
    const other = (sessionId: string, h: number, agent: string, model: string) => ({ ...step(sessionId, h, agent, 1000, 10, model), provider: "prov2" })
    // Only the sample session counts: over all the sessions of the agent glm-5.4#max has the most steps, in the sample session glm-5.3-flash has.
    expect(pick([step("ses_r1", 1, "orchestrator", 1000, 10, M.flash), step("ses_r1", 2, "orchestrator", 1000, 10, M.flash), step("ses_r1", 3, "orchestrator", 1000, 10, M.flash), step("ses_r1", 4, "orchestrator", 1000, 10, M.main),
      step("ses_r2", 1, "orchestrator", 1000, 10, M.main), step("ses_r2", 2, "orchestrator", 1000, 10, M.main), step("ses_r2", 3, "orchestrator", 1000, 10, M.main)])).toEqual({ model: "glm-5.3-flash", input: 0.5, cacheRead: 0.05 })
    // The most steps win over the most tokens, and over the model of the last step.
    expect(pick([step("ses_r1", 1, "orchestrator", 1000, 10, M.main), step("ses_r1", 2, "orchestrator", 1000, 10, M.main), step("ses_r1", 3, "orchestrator", 9000, 90, M.flash)])).toEqual({ model: "glm-5.4#max", input: 1, cacheRead: 0.1 })
    // A tie on steps and tokens: the smaller key, provider and model.
    expect(pick([step("ses_r1", 1, "orchestrator", 1000, 10, M.main), step("ses_r1", 2, "orchestrator", 1000, 10, M.flash)])).toEqual({ model: "glm-5.3-flash", input: 0.5, cacheRead: 0.05 })
    expect(pick([step("ses_r1", 1, "orchestrator", 1000, 10, M.main), other("ses_r1", 2, "orchestrator", M.main)])).toEqual({ model: "glm-5.4#max", input: 1, cacheRead: 0.1 })
    // One name under two providers is two models: here prov2 has the most steps, at its own price.
    expect(pick([step("ses_r1", 1, "orchestrator", 1000, 10, M.main), other("ses_r1", 2, "orchestrator", M.main), other("ses_r1", 3, "orchestrator", M.main)])).toEqual({ model: "glm-5.4#max", input: 7, cacheRead: 0.7 })
    // The base rate whatever the context of the steps: a step above the tier still prices at the cost without a tier.
    const tiered = priceIndex([{ provider: "prov", id: "glm-5.4", modelId: "glm-5.4", costs: [{ input: 9, output: 9, cacheRead: 0.9, cacheWrite: 9, tierSize: 200_000 }, { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 }] }])
    expect(compute({ ...fixtureRows(), steps: [step("ses_r1", 1, "orchestrator", 250_000, 10, M.main)] }, "7d", NOW, { sources: false, prices: tiered }).byAgent[0].samplePrice).toEqual({ model: "glm-5.4#max", input: 1, cacheRead: 0.1 })
    // A model whose costs are all tiers: the tier of the smallest size.
    const tiersOnly = priceIndex([{ provider: "prov", id: "glm-5.4", modelId: "glm-5.4", costs: [{ input: 3, output: 3, cacheRead: 0.3, cacheWrite: 3, tierSize: 1_000 }, { input: 9, output: 9, cacheRead: 0.9, cacheWrite: 9, tierSize: 200_000 }] }])
    expect(compute({ ...fixtureRows(), steps: [step("ses_r1", 1, "orchestrator", 1000, 10, M.main)] }, "7d", NOW, { sources: false, prices: tiersOnly }).byAgent[0].samplePrice).toEqual({ model: "glm-5.4#max", input: 3, cacheRead: 0.3 })
  })
})

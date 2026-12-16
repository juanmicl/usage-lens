import { describe, expect, it } from "vitest"
import type { SourceRow } from "../src/shared/contract"
import { recommend, type RecommendStats } from "../src/shared/recommend"
const base: RecommendStats = { steps: 100, totalTokens: 100_000, maxContext: 100_000, meanContext: 100_000, stepsOver300k: 0,
  sources: [{ key: "read", count: 1, growth: 10, downstream: 90 }, { key: "shell", count: 1, growth: 10, downstream: 10 }], fixedCost: [], conversations: [] }
describe("recommend", () => {
  it("says nothing on a quiet period", () => { expect(recommend(base)).toEqual([]) })
  it("asks to compact earlier, with the quotient over 150k", () => {
    const [r] = recommend({ ...base, maxContext: 848_346, meanContext: 477_000, stepsOver300k: 60 })
    expect(r).toMatchObject({ rule: "long-context", percent: 60, figure: "context reaches 848.35k tokens", advice: "Compact earlier: the mean context is about 3 times 150k", setting: "compaction.buffer" })
  })
  it("does not ask to compact when the gain would be less than two", () => {
    expect(recommend({ ...base, maxContext: 848_346, meanContext: 200_000, stepsOver300k: 60 })).toEqual([])
  })
  it("asks to trim the shell output above a quarter of the re-read cost", () => {
    const [r] = recommend({ ...base, sources: [{ key: "shell", count: 1, growth: 10, downstream: 300 }, { key: "read", count: 1, growth: 10, downstream: 100 }] })
    expect(r).toMatchObject({ rule: "shell-output", percent: 75, figure: "75.0 % of the re-read cost of new content comes from shell output", advice: "Trim the output of tools", setting: "tool_output.max_bytes or tool_output.max_lines" })
  })
  it("asks for shorter sub-agent reports above a fifth", () => {
    const [r] = recommend({ ...base, sources: [{ key: "subagent result", count: 1, growth: 10, downstream: 21 }, { key: "read", count: 1, growth: 10, downstream: 79 }] })
    expect(r).toMatchObject({ rule: "subagent-reports", percent: 21, advice: "Ask the sub-agents for shorter reports" })
  })
  it("flags a skill loaded three times for almost nothing", () => {
    const [r] = recommend({ ...base, sources: [{ key: "skill", count: 3, growth: 10, downstream: 1 }, { key: "read", count: 1, growth: 10, downstream: 999 }] })
    expect(r).toMatchObject({ rule: "unused-skill", figure: "a skill loaded 3 times for 0.1 % of the cost", advice: "Take it out of the list" })
  })
  it("says the dollars of the re-reads when every source carries them", () => {
    const sources: SourceRow[] = [{ key: "shell", count: 1, growth: 10, downstream: 300, cost: 0.12 }, { key: "read", count: 1, growth: 10, downstream: 100, cost: 0.04 }]
    const [r] = recommend({ ...base, sources })
    expect(r.figure).toBe("75.0 % of the re-read cost of new content comes from shell output, $0.12 of $0.16 at list price")
  })
  it("says the dollars of the sub-agent reports, whose key is not its rule", () => {
    const sources: SourceRow[] = [{ key: "subagent result", count: 1, growth: 10, downstream: 300, cost: 0.3 }, { key: "read", count: 1, growth: 10, downstream: 100, cost: 0.05 }]
    const [r] = recommend({ ...base, sources })
    expect(r.figure).toBe("75.0 % of the re-read cost of new content comes from sub-agent results, $0.30 of $0.35 at list price")
  })
  it("says no dollars when one source carries none", () => {
    const sources: SourceRow[] = [{ key: "shell", count: 1, growth: 10, downstream: 300, cost: 0.12 }, { key: "read", count: 1, growth: 10, downstream: 100 }]
    const [r] = recommend({ ...base, sources })
    expect(r.figure).toBe("75.0 % of the re-read cost of new content comes from shell output")
  })
  it("says the dollars of a skill that is loaded and hardly read", () => {
    const sources: SourceRow[] = [{ key: "skill", count: 3, growth: 10, downstream: 5, cost: 0.01 }, { key: "read", count: 1, growth: 10, downstream: 995, cost: 0.99 }]
    const r = recommend({ ...base, sources }).find((x) => x.rule === "unused-skill")
    expect(r?.figure).toBe("a skill loaded 3 times for 0.5 % of the cost, $0.01 of $1.00 at list price")
  })
  it("flags an agent that is expensive to start", () => {
    const [r] = recommend({ ...base, fixedCost: [{ agent: "fixer", median: 42_106, samples: 178 }, { agent: "oracle", median: 28_954, samples: 150 }] })
    expect(r).toMatchObject({ rule: "heavy-start", percent: 54.3, figure: "fixer: 42.11k tokens to start a session", advice: "Review the tools and the instructions that agent inherits" })
  })
  it("flags conversations longer than a day, by the tokens they hold", () => {
    const [r] = recommend({ ...base, conversations: [{ tokens: 91_888, spanMs: 25 * 3_600_000 }, { tokens: 8_112, spanMs: 3_600_000 }] })
    expect(r).toMatchObject({ rule: "long-conversation", percent: 91.9, figure: "1 conversations over 24 hours", advice: "One conversation per task" })
  })
  it("keeps at most five, largest percentage first", () => {
    const all = recommend({ ...base, maxContext: 848_346, meanContext: 477_000, stepsOver300k: 99,
      sources: [{ key: "shell", count: 1, growth: 10, downstream: 300 }, { key: "subagent result", count: 3, growth: 10, downstream: 200 }, { key: "skill", count: 3, growth: 10, downstream: 1 }],
      fixedCost: [{ agent: "fixer", median: 42_106, samples: 178 }], conversations: [{ tokens: 91_888, spanMs: 25 * 3_600_000 }] })
    expect(all.map((r) => r.rule)).toEqual(["heavy-start", "long-context", "long-conversation", "shell-output", "subagent-reports"])   // six fire; unused-skill is the sixth
    expect(all.map((r) => r.percent)).toEqual([...all.map((r) => r.percent)].sort((a, b) => b - a))
  })
  it("drops the rules that need sources when they were truncated", () => {
    const all = recommend({ ...base, maxContext: 848_346, meanContext: 477_000, stepsOver300k: 99, sources: null })
    expect(all.map((r) => r.rule)).toEqual(["long-context"])
  })
  it("keeps quiet when nothing costs a re-read", () => {
    expect(recommend({ ...base, sources: [{ key: "skill", count: 3, growth: 10, downstream: 0 }] })).toEqual([])
  })
  it("keeps quiet on a cost that is not a number", () => {
    expect(recommend({ ...base, sources: [{ key: "shell", count: 1, growth: 10, downstream: NaN }, { key: "read", count: 1, growth: 10, downstream: 10 }] })).toEqual([])
  })
})

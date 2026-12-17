import { describe, expect, it } from "vitest"
import { rowKeyOf, standingCut, standingLabel, standingMeasured, standingNote, standingOf, standingPriceNote, standingSamples, standingSkillsNote, type ContextPart, type ContextUsage, type RowKey, type SkillEntry, type Standing, type StandingSample } from "../src/tui/standing"
import type { Share } from "../src/shared/contract"

const part = (label: string, source: string, tokens: number): ContextPart => ({ label, source, tokens })
const usage = (source: string, system?: ContextPart[], tools?: ContextPart[]): ContextUsage => ({ prompt: { source, system, tools } })
const rowOf = (s: Standing, key: RowKey) => s.rows.find((r) => r.key === key)!

describe("standing", () => {
  const A: StandingSample = { agent: "orchestrator", sessionId: "ses_a", steps: 3 }
  const B: StandingSample = { agent: "build", sessionId: "ses_b", steps: 1 }
  const usageA = usage("live", [
    part("Agent prompt: orchestrator", "agent/orchestrator", 100),
    part("/home/u/code/alpha/AGENTS.md", "core/instructions", 200),
    part("environment", "core/environment", 12),
  ], [part("shell", "tool/shell", 50)])
  const usageB = usage("live", [
    part("Agent prompt: build", "agent/build", 20),
    part("skill-guidance", "core/skill-guidance", 5),
  ], [part("read", "tool/read", 10), part("grep", "tool/grep", 20)])

  it("is measured inside a session only: the report of all sessions carries no session", () => {
    expect(standingMeasured({})).toBe(false)
    expect(standingMeasured({ session: { id: "ses_r1", title: "", project: "", projectId: "" } })).toBe(true)
  })
  it("takes the agents with the most steps, six at most, in that order", () => {
    const row = (key: string, steps: number): Share => ({ key, sessions: 1, steps, tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, share: 0, sample: `ses_${key}` })
    const byAgent = [row("a", 9), row("b", 1), row("c", 5), row("d", 3), row("e", 7), row("f", 2), row("g", 4), row("h", 6)]
    expect(standingSamples(byAgent).map((x) => x.sessionId)).toEqual(["ses_a", "ses_e", "ses_h", "ses_c", "ses_g", "ses_d"])
    expect(standingSamples([])).toEqual([])
  })
  it("sorts a source into its row, and one never seen into Other", () => {
    expect([rowKeyOf("agent/orchestrator"), rowKeyOf("core/instructions"), rowKeyOf("core/cwd-instructions"), rowKeyOf("core/agent"), rowKeyOf("core/skill-guidance"), rowKeyOf("core/codemode"), rowKeyOf("core/mcp-guidance"), rowKeyOf("core/system"), rowKeyOf("core/system-model"), rowKeyOf("plugin/identity"), rowKeyOf("vendor/thing")])
      .toEqual(["agent", "instructions", "instructions", "agent", "skills", "codemode", "codemode", "codemode", "codemode", "other", "other"])
  })
  it("weighs each sample by its steps", () => {
    const s = standingOf([A, B], [usageA, usageB], 10)
    expect(s.rows.map((r) => r.key)).toEqual(["instructions", "agent", "tools", "other", "skills"])
    expect(rowOf(s, "instructions")).toMatchObject({ name: "Instructions", inPeriod: 600, perRequest: 150, names: [{ label: "/home/u/code/alpha/AGENTS.md", tokens: 600 }] })
    expect(rowOf(s, "agent").inPeriod).toBe(320)
    expect(rowOf(s, "agent").names.map((n) => n.label)).toEqual(["Agent prompt: orchestrator", "Agent prompt: build"])
    expect(rowOf(s, "tools")).toMatchObject({ inPeriod: 180, perRequest: 45, count: 1, names: [{ label: "shell", tokens: 50 }] })
    expect(rowOf(s, "other").inPeriod).toBe(36)
    expect(rowOf(s, "skills")).toMatchObject({ name: "Skills list", inPeriod: 5, names: [] })
    expect(rowOf(s, "instructions").part).toBeCloseTo(600 / 1141, 6)
    expect(s).toMatchObject({ perRequest: 285.25, inPeriod: 1141, agents: 2, coveredSteps: 4, totalSteps: 10, estimated: false })
  })
  it("leaves a sample that failed out, with its steps", () => {
    const s = standingOf([A, B], [usageA, undefined], 10)
    expect(s).toMatchObject({ agents: 1, coveredSteps: 3, inPeriod: 1086, perRequest: 362 })
    expect(s.rows.map((r) => r.key)).toEqual(["instructions", "agent", "tools", "other"])
  })
  it("leaves a malformed answer out, with its steps, instead of crashing or counting it", () => {
    const bad = [
      {},                                                           // no prompt
      { prompt: null },                                             // a prompt of nothing
      { prompt: { source: "estimated", system: null, tools: [] } }, // a system that is not an array, and would lie about being estimated
      { prompt: { source: "live", system: 42, tools: "x" } },       // neither system nor tools is an array
      usage("live", [null as unknown as ContextPart, part("ok", "core/date", 4)], []),
    ] as unknown as (ContextUsage | undefined)[]
    const s = standingOf([B, B, B, B, A, B], [bad[0], bad[1], bad[2], bad[3], usageA, bad[4]], 10)
    expect(s).toMatchObject({ agents: 2, coveredSteps: 4, inPeriod: 1090, perRequest: 272.5, estimated: false })
    expect(s.rows.map((r) => r.key)).toEqual(["instructions", "agent", "tools", "other"])
    expect(rowOf(s, "other").inPeriod).toBe(40)                    // 36 of A, 4 of the one part that survived the malformed answer
    expect(rowOf(s, "tools")).toMatchObject({ count: 1, names: [{ label: "shell", tokens: 50 }] })
  })
  it("says how many labels of a row the period holds beyond the three shown", () => {
    const six = usage("live", [
      part("a", "core/instructions", 10), part("b", "core/instructions", 60), part("c", "core/instructions", 30),
      part("d", "core/instructions", 20), part("e", "core/instructions", 50), part("f", "core/instructions", 40),
      part("codemode", "core/codemode", 5),
    ], [])
    const s = standingOf([A], [six], 3)
    const row = rowOf(s, "instructions")
    expect(row.names.map((n) => n.label)).toEqual(["b", "e", "f"])
    expect(row.more).toBe(3)
    expect(rowOf(s, "codemode").more).toBeUndefined()
  })
  it("sums the tokens of one label shared by two samples instead of keeping the last", () => {
    const file = part("/home/u/code/alpha/AGENTS.md", "core/instructions", 100)
    const s = standingOf([A, B], [usage("live", [file], []), usage("live", [{ ...file, tokens: 40 }], [])], 10)
    // A weighs 3 steps, B one: 300 + 40
    expect(rowOf(s, "instructions").names).toEqual([{ label: "/home/u/code/alpha/AGENTS.md", tokens: 340, steps: 4 }])
  })
  it("orders rows of the same weight in the order of the band", () => {
    const s = standingOf([A], [usage("live", [part("Agent prompt: a", "agent/a", 100), part("/home/u/code/alpha/AGENTS.md", "core/instructions", 100)], [])], 3)
    expect(s.rows.map((r) => r.key)).toEqual(["agent", "instructions"])
  })
  it("does not name a label of no tokens", () => {
    const s = standingOf([A], [usage("live", [part("Agent prompt: a", "agent/a", 100), part("Agent prompt: z", "agent/z", 0)], [])], 3)
    expect(rowOf(s, "agent").names.map((n) => n.label)).toEqual(["Agent prompt: a"])
  })
  it("counts a source never seen in Other and in the total", () => {
    const s = standingOf([B], [usage("live", [part("thing", "vendor/thing", 7)], [])], 1)
    expect(s.rows).toHaveLength(1)
    expect(s.rows[0]).toMatchObject({ key: "other", inPeriod: 7 })
    expect(s.inPeriod).toBe(7)
  })
  it("reads the answer of OpenCode as estimated", () => {
    const s = standingOf([A], [usage("estimated", usageA.prompt.system, [])], 3)
    expect(s.estimated).toBe(true)
    expect(standingOf([A], [{ prompt: { system: usageA.prompt.system, tools: [] } }], 3).estimated).toBe(true)
  })
  it("gives zeros, and no NaN, with nothing measured", () => {
    for (const s of [standingOf([], [], 0), standingOf([A], [undefined], 3)]) {
      expect(s).toMatchObject({ rows: [], perRequest: 0, inPeriod: 0, agents: 0, coveredSteps: 0 })
    }
    expect(standingOf([A], [{ prompt: { source: "live", system: [part("x", "core/date", NaN)] , tools: [] } }], 3).inPeriod).toBe(0)
  })
  it("keeps three names at most, the heaviest first; a tool of no token counts and is not named", () => {
    const many = usage("live", [part("Agent prompt: a", "agent/a", 1), part("Agent prompt: b", "agent/b", 5), part("Agent prompt: c", "agent/c", 3), part("Agent prompt: d", "agent/d", 2)], [part("t1", "tool/t1", 0), part("t2", "tool/t2", 9)])
    const s = standingOf([A], [many], 3)
    expect(rowOf(s, "agent").names.map((n) => n.label)).toEqual(["Agent prompt: b", "Agent prompt: c", "Agent prompt: d"])
    expect(rowOf(s, "tools")).toMatchObject({ count: 2, names: [{ label: "t2", tokens: 9 }] })
  })
  it("names the count of the lead sample, the one with the most steps", () => {
    const s = standingOf([A, B], [undefined, usageB], 4)
    expect(rowOf(s, "tools").count).toBe(2)
  })
  it("writes the note of the band", () => {
    expect(standingNote(standingOf([A, B], [usageA, usageB], 10))).toBe("Measured on 2 agents, 40.0 % of the steps, as the context stands now.")
    expect(standingNote(standingOf([A], [usageA], 3))).toBe("Measured on 1 agent, 100.0 % of the steps, as the context stands now.")
  })
  it("formats item labels by row kind and masks instruction paths when hidden", () => {
    expect(standingLabel("agent", "Agent prompt: orchestrator", false)).toBe("orchestrator")
    // `core/agent` lands here too, and the host labels it without the prefix: nothing but that prefix may disappear.
    expect(standingLabel("agent", "agent", true)).toBe("agent")
    expect(standingLabel("agent", "Agent prompt: orchestrator", true)).toBe("orchestrator")
    expect(standingLabel("instructions", "/home/u/code/alpha/AGENTS.md", false)).toBe("alpha/AGENTS.md")
    expect(standingLabel("instructions", "/home/u/code/alpha/AGENTS.md", true)).toMatch(/^file #[0-9a-f]{6}$/)
    // 2.5.1 sends the files of the working directory under core/cwd-instructions: h masks them the same way.
    expect(standingLabel(rowKeyOf("core/cwd-instructions"), "/remote/work/svc/AGENTS.md", true)).toMatch(/^file #[0-9a-f]{6}$/)
    expect(standingLabel("tools", "shell", true)).toBe("shell")
    expect(standingLabel("codemode", "codemode", true)).toBe("codemode")
    expect(standingLabel("other", "environment", true)).toBe("environment")
  })
})

describe("the band at the cached and the uncached price", () => {
  const price = (model: string, input: number, cacheRead: number) => ({ model, input, cacheRead })
  const A: StandingSample = { agent: "orchestrator", sessionId: "ses_a", steps: 3, price: price("glm-5.4#max", 1, 0.1) }
  const B: StandingSample = { agent: "build", sessionId: "ses_b", steps: 1, price: price("glm-5.3-flash", 0.5, 0.05) }
  const usageA = usage("live", [part("Agent prompt: orchestrator", "agent/orchestrator", 100), part("/home/u/code/alpha/AGENTS.md", "core/instructions", 200)], [part("shell", "tool/shell", 300)])
  const usageB = usage("live", [part("Agent prompt: build", "agent/build", 50), part("/home/u/code/alpha/AGENTS.md", "core/instructions", 200)])

  it("prices a row by the samples that carry it, each weighing by its steps", () => {
    const s = standingOf([A, B], [usageA, usageB], 4)
    const instructions = rowOf(s, "instructions")
    expect(instructions.perRequest).toBe(200)
    expect(instructions.cached).toBeCloseTo(17.5e-6, 12)
    expect(instructions.uncached).toBeCloseTo(175e-6, 12)
    expect(instructions.names[0].steps).toBe(4)
    expect(instructions.names[0].cached).toBeCloseTo(17.5e-6, 12)
    expect(rowOf(s, "agent").perRequest).toBe(87.5)
    expect(rowOf(s, "agent").cached).toBeCloseTo(8.125e-6, 12)
    expect(rowOf(s, "agent").uncached).toBeCloseTo(81.25e-6, 12)
    expect(rowOf(s, "tools").cached).toBeCloseTo(22.5e-6, 12)
    expect(rowOf(s, "tools").names[0].cached).toBeCloseTo(30e-6, 12)     // an item of tools is the lead sample's
    expect(rowOf(s, "tools").names[0].uncached).toBeCloseTo(300e-6, 12)
    expect(s.perRequest).toBe(512.5)
    expect(s.cached).toBeCloseTo(48.125e-6, 12)
    expect(s.uncached).toBeCloseTo(481.25e-6, 12)
    expect(s.priced).toEqual([{ agent: "orchestrator", model: "glm-5.4#max" }, { agent: "build", model: "glm-5.3-flash" }])
    expect(s.unpriced).toEqual([])
  })
  it("leaves without dollars what a sample without a price carries, and names its agent", () => {
    const s = standingOf([A, { ...B, price: undefined }], [usageA, usageB], 4)
    expect(rowOf(s, "instructions").cached).toBeUndefined()
    expect(rowOf(s, "instructions").perRequest).toBe(200)
    expect(rowOf(s, "agent").uncached).toBeUndefined()
    expect(s.cached).toBeUndefined()
    expect(rowOf(s, "tools").cached).toBeCloseTo(22.5e-6, 12)             // carried by the priced sample alone
    expect(s.priced).toEqual([{ agent: "orchestrator", model: "glm-5.4#max" }])
    expect(s.unpriced).toEqual(["build"])
  })
  it("says which model priced each agent, and who has no price", () => {
    expect(standingPriceNote(standingOf([A, B], [usageA, usageB], 4))).toBe("Priced at glm-5.4#max and glm-5.3-flash at list price.")
    expect(standingPriceNote(standingOf([A, { ...B, price: undefined }], [usageA, usageB], 4))).toBe("Priced at glm-5.4#max at list price; build has no price.")
    expect(standingPriceNote(standingOf([{ ...A, price: undefined }, { ...B, price: undefined }], [usageA, usageB], 4))).toBe("No model of the agents measured has a price.")
    expect(standingPriceNote(standingOf([], [], 0))).toBeUndefined()
  })
  it("says what cutting the heaviest file of instructions to the target would save, and nothing under the target or without a price", () => {
    const big = { ...A, steps: 3_000, price: price("glm-5.4#max", 1, 0.01) }
    const heavy = usage("estimated", [part("/home/u/code/alpha/AGENTS.md", "core/instructions", 24_000)])
    expect(standingCut(standingOf([big], [heavy], 3_000), 10_000)).toBe("at 10k: about 42M tokens less carried in the period, $0.42 at the cached price")
    expect(standingCut(standingOf([big], [{ ...heavy, prompt: { ...heavy.prompt, source: "live" } }], 3_000), 10_000)).toBe("at 10k: 42M tokens less carried in the period, $0.42 at the cached price")
    expect(standingCut(standingOf([A], [usageA], 3), 10_000)).toBeUndefined()
    expect(standingCut(standingOf([{ ...big, price: undefined }], [heavy], 3_000), 10_000)).toBeUndefined()
  })
  it("carries the price of a row into its sample", () => {
    const row = (key: string, steps: number): Share => ({ key, sessions: 1, steps, tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, share: 0, sample: `ses_${key}`, samplePrice: { model: "m", input: 1, cacheRead: 0.1 } })
    expect(standingSamples([row("a", 3)])[0].price).toEqual({ model: "m", input: 1, cacheRead: 0.1 })
  })
  it("prices the cut at the samples that carry the file, whoever else was measured", () => {
    const carrier = { ...A, steps: 3_000, price: price("glm-5.4#max", 1, 0.1) }
    const other = { agent: "build", sessionId: "ses_b", steps: 1_000 }
    const heavy = usage("estimated", [part("/home/u/code/alpha/AGENTS.md", "core/instructions", 24_000)])
    const thin = usage("live", [part("Agent prompt: build", "agent/build", 50)])
    expect(standingCut(standingOf([carrier, other], [heavy, thin], 4_000), 10_000)).toBe("at 10k: about 42M tokens less carried in the period, $4.20 at the cached price")
  })
  it("names each model once in the note, whoever shares it", () => {
    expect(standingPriceNote(standingOf([A, { ...B, price: A.price }], [usageA, usageB], 4))).toBe("Priced at glm-5.4#max at list price.")
  })
  it("counts the steps of a sample once in an item, whatever the number of its parts of one label", () => {
    const twice = usage("live", [part("/home/u/code/alpha/AGENTS.md", "core/instructions", 12_000), part("/home/u/code/alpha/AGENTS.md", "core/cwd-instructions", 12_000)])
    const item = rowOf(standingOf([{ ...A, steps: 30 }], [twice], 30), "instructions").names[0]
    expect(item.steps).toBe(30)
    expect(item.tokens).toBe(720_000)
  })
  it("shows no dollars in an item of tools when its row shows none", () => {
    const s = standingOf([A, { ...B, price: undefined }], [usageA, usage("live", [], [part("shell", "tool/shell", 100)])], 4)
    expect(rowOf(s, "tools").cached).toBeUndefined()
    expect(rowOf(s, "tools").names[0].cached).toBeUndefined()
    expect(rowOf(s, "tools").names[0].tokens).toBe(300)             // the lead sample's, as today
  })
})

describe("the split of the skills row", () => {
  const usage = (tokens: number): ContextUsage => ({ prompt: { source: "live", system: [{ label: "skill-guidance", source: "core/skill-guidance", tokens }], tools: [] } })
  const B: StandingSample = { agent: "build", sessionId: "ses_b", steps: 1 }
  const skill = (id: string, name: string, description?: string): SkillEntry => ({ id, name, description })
  const entryOf = (s: Standing, label: string) => s.rows.find((r) => r.key === "skills")!.names.find((n) => n.label === label)!

  it("splits the row by the size of each catalog entry, the heaviest first, three at most", () => {
    const skills = [skill("alpha", "Alpha", "a".repeat(100)), skill("beta", "Beta", "b".repeat(200)), skill("gamma", "Gam", "g".repeat(8)), skill("delta", "D", "d".repeat(50))]
    const s = standingOf([B], [usage(400)], 1, skills)
    const row = s.rows.find((r) => r.key === "skills")!
    // weights 195, 293, 101, 141 + 433 of fixed preamble = 1163 chars
    expect(entryOf(s, "beta").tokens).toBeCloseTo(400 * (293 / 1163), 6)
    expect(entryOf(s, "alpha").tokens).toBeCloseTo(400 * (195 / 1163), 6)
    expect(entryOf(s, "delta").tokens).toBeCloseTo(400 * (141 / 1163), 6)
    expect(row.names.map((n) => n.label)).toEqual(["beta", "alpha", "delta"])
    expect(row.count).toBe(4)
    // The fixed guidance preamble stays out of the split.
    expect(row.names.reduce((t, n) => t + n.tokens, 0)).toBeLessThan(row.inPeriod)
  })
  it("says that the share of each skill is an estimate only when the row is split", () => {
    expect(standingSkillsNote(standingOf([B], [usage(400)], 1, [skill("alpha", "Alpha", "does things")]))).toBe("Per skill, estimated from the size of its entry in the catalog; the fixed guidance is left out.")
    expect(standingSkillsNote(standingOf([B], [usage(400)], 1))).toBeUndefined()
    expect(standingSkillsNote(standingOf([], [], 0))).toBeUndefined()
  })
  it("ties of equal entry size keep the order of the catalog", () => {
    const row = standingOf([B], [usage(100)], 1, [skill("aa", "X", "d1"), skill("bb", "Y", "d2")]).rows.find((r) => r.key === "skills")!
    expect(row.names.map((n) => n.label)).toEqual(["aa", "bb"])
    expect(row.names[0].tokens).toBeCloseTo(row.names[1].tokens, 6)
    expect(row.count).toBe(2)
  })
  it("prices the split: the row like any row, each skill its share of the row", () => {
    const priced: StandingSample = { agent: "build", sessionId: "ses_b", steps: 1, price: { model: "m", input: 1, cacheRead: 0.1 } }
    const skills = [skill("alpha", "Alpha", "a".repeat(100)), skill("beta", "Beta", "b".repeat(200))]
    const s = standingOf([priced], [usage(400)], 1, skills)
    const row = s.rows.find((r) => r.key === "skills")!
    // weights 195, 293 + 433 of preamble = 921 chars; 400 tokens over the one step at 0.1 and 1 per million
    expect(s.cached).toBeCloseTo(40e-6, 12)
    expect(row.cached).toBeCloseTo(40e-6, 12)
    expect(row.uncached).toBeCloseTo(400e-6, 12)
    const beta = row.names.find((n) => n.label === "beta")!
    expect(beta.steps).toBe(1)
    expect(beta.cached).toBeCloseTo(40e-6 * (293 / 921), 12)
    expect(beta.uncached).toBeCloseTo(400e-6 * (293 / 921), 12)
  })
  it("counts only the skills OpenCode advertises: with a description, and not autoinvoke false", () => {
    const off = { id: "off", name: "O", description: "real words", autoinvoke: false }
    const skills = [off, skill("bare", "B"), skill("blank", "S", "   "), skill("kept", "K", "kept words")]
    const row = standingOf([B], [usage(400)], 1, skills).rows.find((r) => r.key === "skills")!
    expect(row.names.map((n) => n.label)).toEqual(["kept"])
    expect(row.count).toBe(1)
    const none = standingOf([B], [usage(400)], 1, [skill("bare", "B"), off]).rows.find((r) => r.key === "skills")!
    expect(none).toMatchObject({ names: [], count: undefined })
  })
  it("leaves the row alone with no catalog", () => {
    const row = standingOf([B], [usage(400)], 1).rows.find((r) => r.key === "skills")!
    expect(row).toMatchObject({ names: [], count: undefined })
    expect(standingOf([B], [usage(400)], 1, []).rows.find((r) => r.key === "skills")).toMatchObject({ names: [], count: undefined })
  })
  it("ignores malformed and empty entries", () => {
    const junk = [null, undefined, {}, { id: "", name: "" }, { id: "ok", name: "Ok", description: "real" }] as unknown as SkillEntry[]
    const row = standingOf([B], [usage(400)], 1, junk).rows.find((r) => r.key === "skills")!
    expect(row.names.map((n) => n.label)).toEqual(["ok"])
    expect(row.count).toBe(1)
  })
})

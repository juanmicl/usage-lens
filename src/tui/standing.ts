// The standing cost of a request: what every request of an agent carries before
// it does anything, measured on the context answers of OpenCode. Pure: no
// drawing, no SDK.

import type { SamplePrice, Share } from "../shared/contract"
import { fmt, fmtUsd, pct } from "../shared/format"
import { visibleFile } from "./view"

export type ContextPart = { label: string; source: string; tokens: number }
export type ContextUsage = { prompt: { source?: string; system?: ContextPart[]; tools?: ContextPart[] } }
export type StandingSample = { agent: string; sessionId: string; steps: number; price?: SamplePrice }
export type SkillEntry = { id: string; name: string; description?: string; autoinvoke?: boolean }
export type StandingName = { label: string; tokens: number; steps: number; cached?: number; uncached?: number }
export type RowKey = "agent" | "instructions" | "tools" | "skills" | "codemode" | "other"
export type StandingRow = { key: RowKey; name: string; perRequest: number; inPeriod: number; part: number; names: StandingName[]; count?: number; more?: number; cached?: number; uncached?: number }
export type Standing = { rows: StandingRow[]; perRequest: number; inPeriod: number; agents: number; coveredSteps: number; totalSteps: number; estimated: boolean; cached?: number; uncached?: number; priced: { agent: string; model: string }[]; unpriced: string[] }

export const STANDING_LIMIT = 6

// The rows in their own order, for the ties of the sort by weight.
const ROW_KEYS: RowKey[] = ["agent", "instructions", "tools", "skills", "codemode", "other"]
// `Instructions` are the files of the user; the `codemode` row holds what OpenCode writes itself: the text of Code Mode, the guidance of MCP and the base prompt of the harness.
const ROW_NAMES: Record<RowKey, string> = { agent: "Agent prompt", instructions: "Instructions", tools: "Tools", skills: "Skills list", codemode: "OpenCode instructions", other: "Other" }

/** The names of the six rows, in the order of `ROW_KEYS`: the band gives each a hue over this closed list, so that a row keeps its color whatever rows are shown. */
export const STANDING_ROW_NAMES: readonly string[] = ROW_KEYS.map((key) => ROW_NAMES[key])

/** The samples the page measures on: the agents with the most steps, six at most, in that order. */
export function standingSamples(byAgent: Share[]): StandingSample[] {
  return (
    [...byAgent]
      .filter((r) => r.steps > 0)
      // Array#sort is stable: equals keep the order of byAgent
      .sort((a, b) => b.steps - a.steps)
      .slice(0, STANDING_LIMIT)
      .map((r) => ({ agent: r.key, sessionId: r.sample, steps: r.steps, price: r.samplePrice }))
  )
}

/** Whether the standing cost is measured and drawn on a report: inside a session only. Across all sessions one sample per agent would carry the context of one folder to steps run in other projects (issue #9). */
export function standingMeasured(report: { session?: unknown }): boolean {
  return report.session !== undefined
}

/** The row a source of the context belongs to: a prompt of the agent or an agent's own instructions, the instructions, a tool, the skills, Code Mode, or other. 2.5.1 sends the base prompt under `core/system` and `core/system-model`, an agent's instructions under `core/agent`. */
export function rowKeyOf(source: string): RowKey {
  if (source.startsWith("agent/") || source === "core/agent") return "agent"
  if (source === "core/instructions" || source === "core/cwd-instructions") return "instructions"
  if (source === "core/skill-guidance") return "skills"
  return source === "core/codemode" || source === "core/mcp-guidance" || source === "core/system" || source === "core/system-model" ? "codemode" : "other"
}

// A token count that is not a finite number of 0 or more reads as none.
const tokensOf = (p: ContextPart): number => (Number.isFinite(p.tokens) && p.tokens >= 0 ? p.tokens : 0)

// An answer the host did not give in the shape promised reads as no answer: one malformed sample must not crash the page nor lie about who was measured.
const validUsage = (u: ContextUsage | undefined): u is ContextUsage =>
  !!u && typeof u.prompt === "object" && u.prompt !== null
  && (u.prompt.system === undefined || Array.isArray(u.prompt.system))
  && (u.prompt.tools === undefined || Array.isArray(u.prompt.tools))
const isPart = (p: ContextPart): boolean => !!p && typeof p.label === "string" && typeof p.source === "string"

// The fixed text of the list of skills, and what one entry of the catalog adds
// around its id, name and description (its tags, indentation and newlines), in
// characters counted in the template of OpenCode 2.5.1, not tokens, so the
// split stays an estimate; the count is written in the checklist. The
// rest of core/skill-guidance is fixed guidance, kept out of the split so
// no skill is over-attributed it.
const SKILL_OVERHEAD_CHARS = 433
const SKILL_ENTRY_CHARS = 85

/** The share of `sum` that each skill of the catalog takes, by the size of its entry, heaviest first, three at most. Only what OpenCode advertises takes a share: it omits skills without a description, or with `autoinvoke: false`, from `<available_skills>`. */
function skillSplit(sum: number, skills: readonly SkillEntry[]): { names: { label: string; tokens: number }[]; count?: number } {
  const valid = skills.filter((s) =>
    !!s
    && ((typeof s.id === "string" && s.id !== "") || (typeof s.name === "string" && s.name !== ""))
    && s.autoinvoke !== false
    && typeof s.description === "string" && s.description.trim() !== "",
  )
  if (valid.length === 0) return { names: [] }
  const entries = valid.map((s) => ({ label: s.id || s.name, weight: (s.id?.length ?? 0) + (s.name?.length ?? 0) + (s.description?.length ?? 0) + SKILL_ENTRY_CHARS }))
  const totalChars = SKILL_OVERHEAD_CHARS + entries.reduce((t, e) => t + e.weight, 0)
  return {
    // Array#sort is stable: ties keep the order of the catalog.
    names: entries.map((e) => ({ label: e.label, tokens: sum * (e.weight / totalChars) })).sort((a, b) => b.tokens - a.tokens).slice(0, 3),
    count: valid.length,
  }
}

// The tokens a row or one label carries in the period, weighed by the steps of
// each sample, and what they cost: a sample without a price adds no dollars and
// marks the place, so what it carries is left without them.
type Carried = { tokens: number; steps: number; cached: number; uncached: number; unpriced: boolean }
const carried = (): Carried => ({ tokens: 0, steps: 0, cached: 0, uncached: 0, unpriced: false })
const addCarried = (c: Carried, weighted: number, steps: number, price: SamplePrice | undefined, first: boolean): void => {
  c.tokens += weighted
  if (first) c.steps += steps
  if (price) {
    c.cached += weighted * price.cacheRead / 1e6
    c.uncached += weighted * price.input / 1e6
  } else c.unpriced = true
}
const ensure = <K, V>(map: Map<K, V>, key: K, make: () => V): V => {
  let v = map.get(key)
  if (v === undefined) map.set(key, v = make())
  return v
}

/** The standing of the samples: `usages[i]` is the answer of `samples[i]`, or `undefined` when it failed. A sample that answered covers its steps, and its tokens weigh by them. */
export function standingOf(samples: readonly StandingSample[], usages: readonly (ContextUsage | undefined)[], totalSteps: number, skills: readonly SkillEntry[] = []): Standing {
  const rowsCarried = new Map<RowKey, Carried>()
  const labelsCarried = new Map<RowKey, Map<string, Carried>>() // per row, the tokens of a label in the period
  let lead: ContextUsage | undefined
  let leadSteps = 0
  let leadPrice: SamplePrice | undefined
  const priced: { agent: string; model: string }[] = []
  const unpriced: string[] = []
  let agents = 0
  let coveredSteps = 0
  let estimated = false
  for (let i = 0; i < samples.length; i++) {
    const u = usages[i]
    if (!validUsage(u)) continue
    const sample = samples[i]
    const steps = sample.steps
    agents++
    coveredSteps += steps
    if (sample.price) priced.push({ agent: sample.agent, model: sample.price.model })
    else unpriced.push(sample.agent)
    if (u.prompt.source !== "live") estimated = true // absent counts as other
    if (!lead) { lead = u; leadSteps = steps; leadPrice = sample.price }
    // A sample is counted once per row and per label, at its first part that carries tokens: a file sent twice per request carries both, and its steps weigh once.
    const rowsSeen = new Set<RowKey>()
    const labelsSeen = new Map<RowKey, Set<string>>()
    for (const p of u.prompt.system ?? []) {
      if (!isPart(p)) continue
      const weighted = tokensOf(p) * steps
      if (weighted <= 0) continue // nothing carried: no tokens, no dollars, no marking
      const key = rowKeyOf(p.source)
      const firstRow = !rowsSeen.has(key)
      if (firstRow) rowsSeen.add(key)
      addCarried(ensure(rowsCarried, key, carried), weighted, steps, sample.price, firstRow)
      // The names of `tools` come from elsewhere, the tools of the lead sample; those of `skills` come from the split by the catalog (`skillSplit`).
      if (key !== "tools" && key !== "skills") {
        const seen = ensure(labelsSeen, key, () => new Set())
        const firstLabel = !seen.has(p.label)
        if (firstLabel) seen.add(p.label)
        addCarried(ensure(ensure(labelsCarried, key, () => new Map()), p.label, carried), weighted, steps, sample.price, firstLabel)
      }
    }
    const tools = (u.prompt.tools ?? []).filter(isPart).reduce((sum, p) => sum + tokensOf(p), 0)
    if (tools > 0) addCarried(ensure(rowsCarried, "tools", carried), tools * steps, steps, sample.price, true)
  }
  const inPeriod = [...rowsCarried.values()].reduce((sum, c) => sum + c.tokens, 0)
  const leadTools = (lead?.prompt.tools ?? []).filter(isPart)
  const rows: StandingRow[] = ROW_KEYS.map((key) => {
    const c = rowsCarried.get(key)
    const sum = c?.tokens ?? 0
    const split = key === "skills" && sum > 0 && skills.length > 0 ? skillSplit(sum, skills) : undefined
    // The labels of a row whose names are only the heaviest three: how many the period holds beyond them, so the page can say "+N more". `tools` and `skills` tell it with `count`.
    const held = labelsCarried.get(key)?.size ?? 0
    const cached = c && !c.unpriced ? c.cached / coveredSteps : undefined
    const uncached = c && !c.unpriced ? c.uncached / coveredSteps : undefined
    const names: StandingName[] =
      split
        ? split.names.map((n) => ({
            ...n,
            steps: c?.steps ?? 0,
            cached: cached === undefined ? undefined : cached * (n.tokens / sum),
            uncached: uncached === undefined ? undefined : uncached * (n.tokens / sum),
          }))
        : key === "tools"
        ? leadTools
            .map((p) => {
              const tokens = tokensOf(p)
              return {
                label: p.label,
                tokens,
                steps: leadSteps,
                cached: leadPrice && cached !== undefined ? tokens * leadPrice.cacheRead / 1e6 : undefined,
                uncached: leadPrice && uncached !== undefined ? tokens * leadPrice.input / 1e6 : undefined,
              }
            })
            .filter((n) => n.tokens > 0)
            .sort((a, b) => b.tokens - a.tokens)
            .slice(0, 3)
        : [...(labelsCarried.get(key) ?? new Map<string, Carried>())] // a Map keeps its order: ties stay as they came
            .map(([label, lc]) => ({
              label,
              tokens: lc.tokens,
              steps: lc.steps,
              cached: lc.unpriced ? undefined : lc.cached / coveredSteps,
              uncached: lc.unpriced ? undefined : lc.uncached / coveredSteps,
            }))
            .sort((a, b) => b.tokens - a.tokens)
            .slice(0, 3)
    return {
      key,
      name: ROW_NAMES[key],
      perRequest: coveredSteps > 0 ? sum / coveredSteps : 0,
      inPeriod: sum,
      part: inPeriod > 0 ? sum / inPeriod : 0,
      names,
      count: key === "tools" ? leadTools.length : split?.count,
      more: held > names.length ? held - names.length : undefined,
      cached,
      uncached,
    }
  })
    .filter((r) => r.inPeriod > 0)
    .sort((a, b) => b.inPeriod - a.inPeriod || ROW_KEYS.indexOf(a.key) - ROW_KEYS.indexOf(b.key))
  // The whole band prices like a row: undefined as soon as a row was carried by a sample without a price.
  const anyUnpriced = [...rowsCarried.values()].some((c) => c.unpriced)
  const bandCached = [...rowsCarried.values()].reduce((t, c) => t + c.cached, 0)
  const bandUncached = [...rowsCarried.values()].reduce((t, c) => t + c.uncached, 0)
  return {
    rows,
    perRequest: coveredSteps > 0 ? inPeriod / coveredSteps : 0,
    inPeriod,
    agents,
    coveredSteps,
    totalSteps,
    estimated,
    cached: anyUnpriced || coveredSteps === 0 ? undefined : bandCached / coveredSteps,
    uncached: anyUnpriced || coveredSteps === 0 ? undefined : bandUncached / coveredSteps,
    priced,
    unpriced,
  }
}

/** The note of the band: on whom it was measured, and how much of the period that covers. */
export function standingNote(s: Standing): string {
  return `Measured on ${s.agents} agent${s.agents === 1 ? "" : "s"}, ${pct(s.totalSteps > 0 ? s.coveredSteps / s.totalSteps : 0)} of the steps, as the context stands now.`
}

/** The line under the table when the skills are split: the share of a skill is an estimate, and the fixed guidance is left out of it. */
export function standingSkillsNote(s: Standing): string | undefined {
  return s.rows.some((r) => r.key === "skills" && r.count !== undefined)
    ? "Per skill, estimated from the size of its entry in the catalog; the fixed guidance is left out."
    : undefined
}

/** The note of the band about price: which model priced the measured agents at list price, and who has none. */
export function standingPriceNote(s: Standing): string | undefined {
  if (s.priced.length === 0 && s.unpriced.length === 0) return undefined
  if (s.priced.length === 0) return "No model of the agents measured has a price."
  const priced = `Priced at ${[...new Set(s.priced.map((p) => p.model))].join(" and ")} at list price.`
  if (s.unpriced.length === 0) return priced
  return `${priced.slice(0, -1)}; ${s.unpriced.join(" and ")} ${s.unpriced.length === 1 ? "has" : "have"} no price.`
}

/** What cutting the heaviest file of instructions to `target` tokens would save, or nothing under the target or without a price. */
export function standingCut(s: Standing, target: number): string | undefined {
  const item = s.rows.find((r) => r.key === "instructions")?.names[0]
  if (!item || item.cached === undefined) return undefined
  // `item.tokens` covers the period: its steps bring it back to one request.
  const perRequest = item.steps > 0 ? item.tokens / item.steps : 0
  if (perRequest <= target) return undefined
  const less = (perRequest - target) * item.steps
  // `item.cached` is averaged over the steps the band covers: undo that average and divide by the tokens the carriers hold in the period, for their price per token.
  const dollars = less * (item.cached * s.coveredSteps / item.tokens)
  return `at ${fmt(target)}: ${s.estimated ? "about " : ""}${fmt(less)} tokens less carried in the period, ${fmtUsd(dollars)} at the cached price`
}

/** How one item under a standing row is named: strips "Agent prompt: " on agents and masks instruction paths under `hidden`. */
export function standingLabel(key: RowKey, label: string, hidden: boolean): string {
  return key === "agent" ? label.replace(/^Agent prompt: /, "") : key === "instructions" ? visibleFile(label, hidden) : label
}

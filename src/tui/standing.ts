// The standing cost of a request: what every request of an agent carries before
// it does anything, measured on the context answers of OpenCode. Pure: no
// drawing, no SDK.

import type { Share } from "../shared/contract"
import { fmt, pct } from "../shared/format"
import { visibleFile } from "./view"

export type ContextPart = { label: string; source: string; tokens: number }
export type ContextUsage = { prompt: { source?: string; system?: ContextPart[]; tools?: ContextPart[] } }
export type StandingSample = { agent: string; sessionId: string; steps: number }
export type SkillEntry = { id: string; name: string; description?: string; autoinvoke?: boolean }
export type StandingName = { label: string; tokens: number }
export type RowKey = "agent" | "instructions" | "tools" | "skills" | "codemode" | "other"
export type StandingRow = { key: RowKey; name: string; perRequest: number; inPeriod: number; part: number; names: StandingName[]; count?: number }
export type Standing = { rows: StandingRow[]; perRequest: number; inPeriod: number; agents: number; coveredSteps: number; totalSteps: number; estimated: boolean }

export const STANDING_LIMIT = 6

// The rows in their own order, for the ties of the sort by weight.
const ROW_KEYS: RowKey[] = ["agent", "instructions", "tools", "skills", "codemode", "other"]
// `Instructions` are the files of the user; the `codemode` row holds what OpenCode writes itself: the text of Code Mode and the guidance of MCP.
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
      .map((r) => ({ agent: r.key, sessionId: r.sample, steps: r.steps }))
  )
}

/** The row a source of the context belongs to: a prompt of the agent, the instructions, a tool, the skills, Code Mode, or other. */
export function rowKeyOf(source: string): RowKey {
  if (source.startsWith("agent/")) return "agent"
  if (source === "core/instructions") return "instructions"
  if (source === "core/skill-guidance") return "skills"
  return source === "core/codemode" || source === "core/mcp-guidance" ? "codemode" : "other"
}

// A token count that is not a finite number of 0 or more reads as none.
const tokensOf = (p: ContextPart): number => (Number.isFinite(p.tokens) && p.tokens >= 0 ? p.tokens : 0)

// An answer the host did not give in the shape promised reads as no answer: one malformed sample must not crash the page nor lie about who was measured.
const validUsage = (u: ContextUsage | undefined): u is ContextUsage =>
  !!u && typeof u.prompt === "object" && u.prompt !== null
  && (u.prompt.system === undefined || Array.isArray(u.prompt.system))
  && (u.prompt.tools === undefined || Array.isArray(u.prompt.tools))
const isPart = (p: ContextPart): boolean => !!p && typeof p.label === "string" && typeof p.source === "string"

// One <skill> entry of the catalog costs its id, name and description plus its
// tags and whitespace; the rest of core/skill-guidance is fixed guidance, kept
// out of the split so no skill is over-attributed it.
const SKILL_OVERHEAD_CHARS = 400

/** The share of `sum` that each skill of the catalog takes, by the size of its entry, heaviest first, three at most. Only what OpenCode advertises takes a share: it omits skills without a description, or with `autoinvoke: false`, from `<available_skills>`. */
function skillSplit(sum: number, skills: readonly SkillEntry[]): { names: StandingName[]; count?: number } {
  const valid = skills.filter((s) =>
    !!s
    && ((typeof s.id === "string" && s.id !== "") || (typeof s.name === "string" && s.name !== ""))
    && s.autoinvoke !== false
    && typeof s.description === "string" && s.description.trim() !== "",
  )
  if (valid.length === 0) return { names: [] }
  const entries = valid.map((s) => ({ label: s.id || s.name, weight: (s.id?.length ?? 0) + (s.name?.length ?? 0) + (s.description?.length ?? 0) + 60 }))
  const totalChars = SKILL_OVERHEAD_CHARS + entries.reduce((t, e) => t + e.weight, 0)
  return {
    // Array#sort is stable: ties keep the order of the catalog.
    names: entries.map((e) => ({ label: e.label, tokens: sum * (e.weight / totalChars) })).sort((a, b) => b.tokens - a.tokens).slice(0, 3),
    count: valid.length,
  }
}

/** The standing of the samples: `usages[i]` is the answer of `samples[i]`, or `undefined` when it failed. A sample that answered covers its steps, and its tokens weigh by them. */
export function standingOf(samples: readonly StandingSample[], usages: readonly (ContextUsage | undefined)[], totalSteps: number, skills: readonly SkillEntry[] = []): Standing {
  const period = new Map<RowKey, number>()
  const byLabel = new Map<RowKey, Map<string, number>>() // per row, the tokens of a label in the period
  let lead: ContextUsage | undefined
  let agents = 0
  let coveredSteps = 0
  let estimated = false
  for (let i = 0; i < samples.length; i++) {
    const u = usages[i]
    if (!validUsage(u)) continue
    const steps = samples[i].steps
    agents++
    coveredSteps += steps
    if (u.prompt.source !== "live") estimated = true // absent counts as other
    lead ??= u
    for (const p of u.prompt.system ?? []) {
      if (!isPart(p)) continue
      const key = rowKeyOf(p.source)
      const tokens = tokensOf(p) * steps
      period.set(key, (period.get(key) ?? 0) + tokens)
      // The names of `tools` and `skills` come from elsewhere: the tools of the lead sample, and none at all.
      if (key !== "tools" && key !== "skills" && tokens > 0) {
        const names = byLabel.get(key) ?? new Map<string, number>()
        names.set(p.label, (names.get(p.label) ?? 0) + tokens)
        byLabel.set(key, names)
      }
    }
    const tools = (u.prompt.tools ?? []).filter(isPart).reduce((sum, p) => sum + tokensOf(p), 0)
    period.set("tools", (period.get("tools") ?? 0) + tools * steps)
  }
  const inPeriod = [...period.values()].reduce((sum, n) => sum + n, 0)
  const leadTools = (lead?.prompt.tools ?? []).filter(isPart)
  const rows: StandingRow[] = ROW_KEYS.map((key) => {
    const sum = period.get(key) ?? 0
    const split = key === "skills" && sum > 0 && skills.length > 0 ? skillSplit(sum, skills) : undefined
    const names: StandingName[] =
      split
        ? split.names
        : key === "tools"
        ? leadTools
            .map((p) => ({ label: p.label, tokens: tokensOf(p) }))
            .filter((n) => n.tokens > 0)
            .sort((a, b) => b.tokens - a.tokens)
            .slice(0, 3)
        : [...(byLabel.get(key) ?? new Map<string, number>())] // a Map keeps its order: ties stay as they came
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([label, tokens]) => ({ label, tokens }))
    return {
      key,
      name: ROW_NAMES[key],
      perRequest: coveredSteps > 0 ? sum / coveredSteps : 0,
      inPeriod: sum,
      part: inPeriod > 0 ? sum / inPeriod : 0,
      names,
      count: key === "tools" ? leadTools.length : split?.count,
    }
  })
    .filter((r) => r.inPeriod > 0)
    .sort((a, b) => b.inPeriod - a.inPeriod || ROW_KEYS.indexOf(a.key) - ROW_KEYS.indexOf(b.key))
  return { rows, perRequest: coveredSteps > 0 ? inPeriod / coveredSteps : 0, inPeriod, agents, coveredSteps, totalSteps, estimated }
}

/** The line above the table: the cost of a request and of the period, with a mark when OpenCode estimated the counts. */
export function standingHeadline(s: Standing): string {
  return `${fmt(s.perRequest)} tokens in every request · ${fmt(s.inPeriod)} in the period${s.estimated ? " ≈" : ""}`
}

/** The line under the headline: on whom it was measured, and how much of the period that covers. */
export function standingNote(s: Standing): string {
  return `Measured on ${s.agents} agent${s.agents === 1 ? "" : "s"}, ${pct(s.totalSteps > 0 ? s.coveredSteps / s.totalSteps : 0)} of the steps, as the context stands now.`
}

/** The line under the table when the skills are split: the share of a skill is an estimate, and the fixed guidance is left out of it. */
export function standingSkillsNote(s: Standing): string | undefined {
  return s.rows.some((r) => r.key === "skills" && r.count !== undefined)
    ? "Per skill, estimated from the size of its entry in the catalog; the fixed guidance is left out."
    : undefined
}

/** How one item under a standing row is named: strips "Agent prompt: " on agents and masks instruction paths under `hidden`. */
export function standingLabel(key: RowKey, label: string, hidden: boolean): string {
  return key === "agent" ? label.replace(/^Agent prompt: /, "") : key === "instructions" ? visibleFile(label, hidden) : label
}

/** The second line of a row: its names with their tokens, or for the tools their count and the heaviest ones. */
export function standingDetail(row: StandingRow, hidden: boolean): string {
  if (row.key === "skills") return ""
  const names = row.names.map((n) => `${standingLabel(row.key, n.label, hidden)} ${fmt(n.tokens)}`)
  if (row.key !== "tools") return names.join(" · ")
  const head = `${row.count ?? 0} tool${row.count === 1 ? "" : "s"}`
  return names.length > 0 ? `${head} · heaviest (per req): ${names.join(", ")}` : head
}

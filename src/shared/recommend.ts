// The advice rules: the figures of the period in, recommendations out (spec
// 5.1 Recommendations). Pure: one function per rule, `recommend` orders and
// cuts to five.
import type { Recommendation, SourceRow } from "./contract"
import { fmt, fmtUsd, pct } from "./format"

export type RecommendStats = {
  steps: number
  totalTokens: number
  maxContext: number
  meanContext: number
  stepsOver300k: number
  sources: SourceRow[] | null // null when the attribution was truncated
  fixedCost: { agent: string; median: number; samples: number }[]
  conversations: { tokens: number; spanMs: number }[]
}

const oneDecimal = (x: number): number => Math.round(x * 10) / 10

// Shares of the downstream re-read cost; `recommend` consults them only
// when the total is a number above zero.
function sourceShares(sources: SourceRow[]): Map<string, number> {
  const total = sources.reduce((t, s) => t + s.downstream, 0)
  return new Map(sources.map((s) => [s.key, total === 0 ? 0 : s.downstream / total]))
}

function longContext(s: RecommendStats): Recommendation | null {
  const q = Math.round(s.meanContext / 150_000)
  if (s.steps === 0 || s.maxContext <= 300_000 || q < 2) return null
  return {
    rule: "long-context",
    percent: oneDecimal((100 * s.stepsOver300k) / s.steps),
    figure: `context reaches ${fmt(s.maxContext)} tokens`,
    advice: `Compact earlier: the mean context is about ${q} times 150k`,
    setting: "compaction.buffer",
  }
}

// `, $part of $whole at list price`, but only when every source carries its
// cost: a row without one (or an empty list) keeps the figure of today.
function costSuffix(sources: SourceRow[], key: string): string {
  if (sources.length === 0 || sources.some((s) => s.cost === undefined)) return ""
  const whole = sources.reduce((t, s) => t + (s.cost ?? 0), 0)
  const part = sources.find((s) => s.key === key)?.cost ?? 0
  return `, ${fmtUsd(part)} of ${fmtUsd(whole)} at list price`
}

function shellOutput(sources: SourceRow[], shares: Map<string, number>): Recommendation | null {
  const share = shares.get("shell") ?? 0
  if (share <= 0.25) return null
  return {
    rule: "shell-output",
    percent: oneDecimal(share * 100),
    figure: `${pct(share)} of the re-read cost of new content comes from shell output${costSuffix(sources, "shell")}`,
    advice: "Trim the output of tools",
    setting: "tool_output.max_bytes or tool_output.max_lines",
  }
}

function subagentReports(sources: SourceRow[], shares: Map<string, number>): Recommendation | null {
  const share = shares.get("subagent result") ?? 0
  if (share <= 0.2) return null
  return {
    rule: "subagent-reports",
    percent: oneDecimal(share * 100),
    figure: `${pct(share)} of the re-read cost of new content comes from sub-agent results${costSuffix(sources, "subagent result")}`,
    advice: "Ask the sub-agents for shorter reports",
  }
}

function unusedSkill(sources: SourceRow[], shares: Map<string, number>): Recommendation | null {
  const skill = sources.find((s) => s.key === "skill")
  const share = shares.get("skill") ?? 0
  if (!skill || skill.count < 3 || share >= 0.01) return null
  return {
    rule: "unused-skill",
    percent: oneDecimal(share * 100),
    figure: `a skill loaded ${skill.count} times for ${pct(share)} of the cost${costSuffix(sources, "skill")}`,
    advice: "Take it out of the list",
  }
}

function heavyStart(s: RecommendStats): Recommendation | null {
  const heavy = s.fixedCost.filter((a) => a.median > 40_000)
  const samples = s.fixedCost.reduce((t, a) => t + a.samples, 0)
  if (heavy.length === 0 || samples === 0) return null
  const first = [...heavy].sort((a, b) => b.median - a.median)[0]
  return {
    rule: "heavy-start",
    percent: oneDecimal((100 * heavy.reduce((t, a) => t + a.samples, 0)) / samples),
    figure: `${first.agent}: ${fmt(first.median)} tokens to start a session`,
    advice: "Review the tools and the instructions that agent inherits",
  }
}

function longConversation(s: RecommendStats): Recommendation | null {
  const over = s.conversations.filter((c) => c.spanMs > 86_400_000)
  if (over.length === 0 || s.totalTokens === 0) return null
  return {
    rule: "long-conversation",
    percent: oneDecimal((100 * over.reduce((t, c) => t + c.tokens, 0)) / s.totalTokens),
    figure: `${over.length} conversations over 24 hours`,
    advice: "One conversation per task",
  }
}

/** The rules that fire, largest `percent` first, at most five. */
export function recommend(s: RecommendStats): Recommendation[] {
  const shares = sourceShares(s.sources ?? [])
  const sources = s.sources
  // The source rules need a re-read cost to be shares of: silent on a
  // truncated attribution (null) and when the downstream cost does not
  // sum to a number above zero (an empty period; NaN included).
  const cost = sources === null ? 0 : sources.reduce((t, x) => t + x.downstream, 0)
  const all = [
    longContext(s),
    sources !== null && cost > 0 ? shellOutput(sources, shares) : null,
    sources !== null && cost > 0 ? subagentReports(sources, shares) : null,
    sources !== null && cost > 0 ? unusedSkill(sources, shares) : null,
    heavyStart(s),
    longConversation(s),
  ].filter((r): r is Recommendation => r !== null)
  return all.sort((a, b) => b.percent - a.percent).slice(0, 5)
}

// The contract between the server and the TUI: the report types (spec 4.2)
// and the RPC definition. Type-only import: nothing from the SDK at run time.
import type { Rpc } from "@opencode/schema/rpc"

export const PERIODS = ["24h", "7d", "30d"] as const
export type Period = (typeof PERIODS)[number]

// The periods a report may take: the three global ones, plus "all", which is
// only ever answered for one session (a session-scoped report).
export const SESSION_PERIODS = ["24h", "7d", "30d", "all"] as const
export type ReportPeriod = (typeof SESSION_PERIODS)[number]

export const PERIOD_MS: Record<Period, number> = {
  "24h": 86_400_000,
  "7d": 604_800_000,
  "30d": 2_592_000_000,
}

// The conversation a session-scoped report answers for: the root of the tree.
export type ReportSession = { id: string; title: string; project: string; projectId: string }

export const RPC_ID = "usage-lens"

export type Tokens = {
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
}

export type Share = {
  key: string
  sessions: number
  steps: number
  tokens: Tokens
  share: number // share of all tokens
}

export type Standing = {
  keys: { key: string; requests: number; tokens: number; share: number }[]
}

export type Rule =
  | "long-context"
  | "shell-output"
  | "subagent-reports"
  | "unused-skill"
  | "heavy-start"
  | "long-conversation"

export type Totals = {
  tokens: Tokens
  steps: number
  conversations: number
  subagents: number
  last5h: { tokens: number; perHour: number }
}

export type Recommendation = {
  rule: Rule
  figure: string
  advice: string
  setting?: string
  percent: number // 0 to 100, for ordering
}

export type SourceRow = { key: string; count: number; growth: number; downstream: number }

export type ErrorCode = "db_not_found" | "db_schema_changed" | "too_slow" | "standing_unavailable"

export type Report = {
  period: ReportPeriod
  from: number // milliseconds, inclusive
  to: number // exclusive
  generatedAt: number
  session?: ReportSession // the conversation of a session-scoped report; absent on a global one
  totals: Totals
  byAgent: Share[]
  byModel: Share[] // key: model id, and "#variant" when set
  conversations: {
    id: string
    title: string
    project: string
    projectId: string
    sessions: number
    agents: string[]
    tokens: Tokens
    share: number
  }[] // the five largest
  sources: SourceRow[] | { truncated: true }
  fixedCost: { agent: string; median: number; samples: number }[]
  standing?: Standing // absent until week 2
  recommendations: Recommendation[]
}

export type Summary = {
  period: "24h"
  from: number
  to: number
  generatedAt: number
  totals: Totals
}

export const rpcDefinition = {
  id: RPC_ID,
  events: {},
  methods: {
    report: {
      input: {
        type: "object",
        properties: {
          period: { type: "string", enum: ["24h", "7d", "30d", "all"] },
          sessionId: { type: "string" },                        // present on a session-scoped report
        },
        required: ["period"],
        additionalProperties: false,
      },
      output: { type: "object" },
      errors: {
        db_not_found: { type: "object" },
        db_schema_changed: { type: "object" },
        too_slow: { type: "object" },
      },
    },
    summary: {
      input: { type: "object", additionalProperties: false },
      output: { type: "object" },
      errors: {
        db_not_found: { type: "object" },
        db_schema_changed: { type: "object" },
        too_slow: { type: "object" },
      },
    },
    standing: {
      input: {
        type: "object",
        properties: { period: { type: "string", enum: ["24h", "7d", "30d"] } },
        required: ["period"],
        additionalProperties: false,
      },
      output: { type: "object" },
      errors: { standing_unavailable: { type: "object" } },
    },
  },
} satisfies Rpc.PortableDefinition

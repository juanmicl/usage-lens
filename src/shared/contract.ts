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

/** A price at the base rate: dollars per million tokens. */
export type SamplePrice = { input: number; cacheRead: number }

export type Share = {
  key: string
  sessions: number
  steps: number
  tokens: Tokens
  share: number // share of all tokens
  cost?: number // what the tokens of the row cost at list price; absent when no step of the row has a price
  sample: string // the session of the key with the most steps; the smallest id between equals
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
  cost?: ListCost
}

export type Recommendation = {
  rule: Rule
  figure: string
  advice: string
  setting?: string
  percent: number // 0 to 100, for ordering
}

export type SourceRow = { key: string; count: number; growth: number; downstream: number; cost?: number } // cost: the re-read cost of the source, in dollars

/** The cost of a period at list price, in dollars, with the tokens of the steps without a price; or a price list that did not answer. Absent when the prices are off. */
export type ListCost = { usd: number; unpriced: number } | { unavailable: true }

export type ErrorCode = "db_not_found" | "db_schema_changed" | "too_slow"

// The default of the setting `standing.target` (spec 8): the tokens to which the heaviest file of instructions is cut in the band.
export const STANDING_TARGET = 10_000

/** What the band of the standing cost needs, carried by the report (spec 5, amended): the target of the cut, and the one model that prices it — the one the steps of the report used the most, as the page names it — with its base rate when it has one and the prices are on. */
export type StandingInfo = { target: number; model: string; price?: SamplePrice }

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
    cost?: number // absent when no step of the conversation has a price
  }[] // the five largest
  sources: SourceRow[] | { truncated: true }
  fixedCost: { agent: string; median: number; samples: number }[]
  standing: StandingInfo // the target of the cut and the one model that prices the band, with its base rate when it has one; the target is the setting, 10 000 by default
  recommendations: Recommendation[]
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
  },
} satisfies Rpc.PortableDefinition

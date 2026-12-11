// The entry OpenCode loads first (spec 4.2, The contract): it registers the
// three RPC methods over one shared service. Type-only SDK import: nothing
// from the SDK runs here, and the module has no top-level await.
import type { Plugin } from "@opencode/plugin"
import type { RpcCallContext, RpcHandlers } from "@opencode/plugin/promise/rpc"
import { SESSION_PERIODS, rpcDefinition, type ReportPeriod } from "../shared/contract"
import { ServiceError, createService } from "./service"

const service = createService()

// The period of a report call: one of the four values, anything else reads
// "24h" (the schema of the definition already refuses other values before a
// handler runs; this is only the `unknown` input of TypeScript).
function periodOf(input: unknown): ReportPeriod {
  return SESSION_PERIODS.find((p) => p === (input as { period?: unknown } | null)?.period) ?? "24h"
}

// The session of a report call: a trimmed non-empty id, anything else none.
function sessionIdOf(input: unknown): string | undefined {
  const id = (input as { sessionId?: unknown } | null)?.sessionId
  return typeof id === "string" && id.trim() !== "" ? id.trim() : undefined
}

// Maps a ServiceError to the handler error of the RPC; any other error keeps
// propagating (the SDK reports it as an internal failure). One helper for
// report and summary; standing answers its error directly. The error data is
// `{}`: without it the host validates `undefined` against the declared error
// and answers rpc.internal instead.
type AnswerContext = RpcCallContext<(typeof rpcDefinition)["methods"]["report" | "summary"]>
async function answer(context: AnswerContext, run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run()
  } catch (e) {
    if (e instanceof ServiceError) {
      if (e.code !== "standing_unavailable") return context.error(e.code, e.message, {})
      throw e                                                        // report and summary never raise it
    }
    throw e
  }
}

export default {
  id: "usage-lens",
  async setup(ctx: Plugin.Context) {
    const handlers: RpcHandlers<typeof rpcDefinition> = {
      report: async (input, context) => answer(context, () => service.report(periodOf(input), sessionIdOf(input))),
      summary: async (_input, context) => answer(context, () => service.summary()),
      standing: async (_input, context) => context.error("standing_unavailable", "The standing cost arrives in week 2", {}),
    }
    await ctx.rpc.register(rpcDefinition, handlers)
  },
}

// The entry OpenCode loads first (spec 4.2, The contract): it registers the
// one RPC method over the shared service. Type-only SDK import: nothing
// from the SDK runs here, and the module has no top-level await.
import type { Plugin } from "@opencode/plugin"
import type { ProviderRecord } from "@opencode/plugin/promise/provider"
import type { RpcCallContext, RpcHandlers } from "@opencode/plugin/promise/rpc"
import { SESSION_PERIODS, rpcDefinition, type ReportPeriod } from "../shared/contract"
import { ServiceError, createService } from "./service"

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

// The target of the standing band from the options of the plugin (spec 8): a
// finite number above zero; absent, or anything else, none, so the default applies.
function standingTargetOf(options: unknown): number | undefined {
  const t = (options as { standing?: { target?: unknown } } | undefined)?.standing?.target
  return typeof t === "number" && Number.isFinite(t) && t > 0 ? t : undefined
}

// Maps a ServiceError to the handler error of the RPC; any other error keeps
// propagating (the SDK reports it as an internal failure). The error data is
// `{}`: without it the host validates `undefined` against the declared error
// and answers rpc.internal instead.
type AnswerContext = RpcCallContext<(typeof rpcDefinition)["methods"]["report"]>
async function answer(context: AnswerContext, run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run()
  } catch (e) {
    if (e instanceof ServiceError) return context.error(e.code, e.message, {})
    throw e
  }
}

export default {
  id: "usage-lens",
  async setup(ctx: Plugin.Context) {
    // A service per setup: the catalog comes from the model domain of the
    // location the plugin is loaded for, and the options of the plugin
    // turn the prices off and set the target of the cut.
    // `ctx.model.list` answers only the available providers: the maker of a
    // subscription's model can be a provider that is neither configured nor
    // connected. The domain provider lists every definition, active or not,
    // so a transform that edits nothing keeps them here. Its callback must
    // never throw: in OpenCode a transform that fails detaches every
    // registration of the plugin.
    const definitions: ProviderRecord[] = []
    let providers = false
    let registering: Promise<unknown> | undefined
    if (typeof ctx.provider?.transform === "function") {
      providers = true
      try {
        registering = ctx.provider
          .transform((editor) => {
            try { definitions.splice(0, definitions.length, ...editor.list()) } catch { /* the definitions stay as they were: a plan then shows no price */ }
          })
          .catch(() => undefined)
      } catch { /* the registration failed: no sellers, as without the domain */ }
    }
    const service = createService({
      ...(typeof ctx.model?.list === "function" ? {
        catalog: async () => {
          // A read of the providers applies the transforms: when none has
          // filled the definitions yet, one is made, and its failure is
          // ignored. Both waits sit inside the cap of the service.
          if (providers && definitions.length === 0 && typeof ctx.provider?.list === "function") {
            try { await ctx.provider.list() } catch { /* the definitions stay empty: a plan then shows no price */ }
          }
          return (await ctx.model.list()).data
        },
      } : {}),
      ...(providers ? { sellers: () => definitions.flatMap((d) => [...d.models.values()].map((m) => ({ providerID: d.provider.id, id: m.id, modelID: m.modelID ?? m.id, cost: m.cost }))) } : {}),
      prices: ctx.options?.prices !== false,
      standingTarget: standingTargetOf(ctx.options),
    })
    const handlers: RpcHandlers<typeof rpcDefinition> = {
      report: async (input, context) => answer(context, () => service.report(periodOf(input), sessionIdOf(input))),
    }
    // A setup that returns leaves the plugin whole: the transform is registered before the RPC is.
    await registering
    await ctx.rpc.register(rpcDefinition, handlers)
  },
}

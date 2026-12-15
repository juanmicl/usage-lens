// The client the /usage-lens page uses to reach the server plugin over the
// RPC of OpenCode. Each call answers the output itself; an error is read with
// errorCode.

import type { RpcCallOptions, RpcClient } from "@opencode/client"
import { rpcDefinition, type Report, type ReportPeriod } from "../shared/contract"

import type { ContextUsage, SkillEntry, StandingSample } from "./standing"

export type Lens = {
  report(period: ReportPeriod, sessionId?: string): Promise<Report>
  standing(samples: readonly StandingSample[]): Promise<(ContextUsage | undefined)[]>
  skills(): Promise<SkillEntry[]>
}

const CODES = new Set([
  "db_not_found",
  "db_schema_changed",
  "too_slow",
  "rpc_unavailable",
])

/** The system code "rpc.unavailable" reads as the page's "rpc_unavailable"; every other code comes out as it is. */
function normalize(code: string): string {
  return code === "rpc.unavailable" ? "rpc_unavailable" : code
}

/** Reads the error code from every plausible shape: e.type, e.data.type, the message of an Error when it is a code, else "unknown". */
export function errorCode(e: unknown): string {
  const obj = e as { type?: unknown; data?: { type?: unknown } } | null
  if (typeof obj?.type === "string") return normalize(obj.type)
  if (typeof obj?.data?.type === "string") return normalize(obj.data.type)
  if (e instanceof Error && CODES.has(e.message)) return normalize(e.message)
  return "unknown"
}

// The plugin is still being loaded when the RPC answers rpc.unavailable:
// wait once for the load to finish, then give up.
const RETRY_MS = 300
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const isUnavailable = (e: unknown) => (e as { type?: unknown } | null)?.type === "rpc.unavailable"

// An answer the host did not give in the shape promised reads as no answer: one
// malformed sample must not crash the page nor lie about who was measured.
const isUsage = (u: unknown): u is ContextUsage =>
  !!u && typeof u === "object" && typeof (u as ContextUsage).prompt === "object" && (u as ContextUsage).prompt !== null
  && Array.isArray((u as ContextUsage).prompt.system)
  && Array.isArray((u as ContextUsage).prompt.tools)

export function createLens(client: unknown, directory?: string): Lens {
  const invoke = async (input: object): Promise<unknown> => {
    const rpc = (client as { rpc?: unknown } | null)?.rpc
    if (typeof rpc !== "function") throw new Error("rpc_unavailable")
    // The real client's rpc is a callable that owns a "call" property — the generic
    // method of the raw client. Calling it instead of the callable lands on
    // /api/rpc/undefined/undefined, so apply the callable itself with client as this.
    const options = directory ? { location: { directory } } : undefined
    const api = (await Reflect.apply(rpc, client, [rpcDefinition])) as Pick<RpcClient<typeof rpcDefinition, RpcCallOptions>, "report">
    return api.report(input, options)
  }
  const call = async (input: object): Promise<unknown> => {
    try {
      return await invoke(input)
    } catch (e) {
      if (!isUnavailable(e)) throw e
      await sleep(RETRY_MS)
      return await invoke(input)
    }
  }
  return {
    report: (period, sessionId) => call(sessionId ? { period, sessionId } : { period }) as Promise<Report>,
    skills: async (): Promise<SkillEntry[]> => {
      try {
        const skillApi = (client as { skill?: unknown } | null)?.skill as { list?: unknown } | undefined
        const list = skillApi?.list
        if (typeof list !== "function") return []
        // The SDK of 2.5.0 declares this endpoint's answer as the raw
        // { location, data } envelope; a bare array is read too, as a
        // tolerance.
        const raw = (await Reflect.apply(list, skillApi, [
          // Fifteen seconds: a host that boots the location on demand can be slow, but a call that never answers must give up.
          directory ? { location: { directory } } : undefined,
          { signal: AbortSignal.timeout(15_000) },
        ])) as unknown
        const items = Array.isArray(raw) ? raw : Array.isArray((raw as { data?: unknown } | null)?.data) ? (raw as { data: unknown[] }).data : []
        return items
          .filter((x): x is { id: string; name: string; description?: string; autoinvoke?: unknown } => {
            const o = x as { id?: unknown; name?: unknown; description?: unknown } | null
            return !!o && typeof o.id === "string" && typeof o.name === "string"
          })
          .map((x) => ({ id: x.id, name: x.name, description: typeof x.description === "string" ? x.description : undefined, ...(typeof x.autoinvoke === "boolean" ? { autoinvoke: x.autoinvoke } : {}) }))
      } catch {
        return []
      }
    },
    standing: async (samples) => {
      try {
        // The experimental endpoint of the context is not on the public surface of
        // the client: read it through a cast, as rpc above.
        const session = (client as { experimental?: { session?: unknown } | null } | null)?.experimental?.session as
          | { contextUsage?: (this: unknown, input: { sessionID: string; topItems: number }) => Promise<unknown> }
          | undefined
        const { contextUsage } = session ?? {}
        if (typeof contextUsage !== "function") return samples.map(() => undefined)
        return Promise.all(
          samples.map(async (sample) => {
            try {
              // No location: this call takes none. The SDK unwraps the { data }
              // envelope of the answer itself. Fifteen seconds, so a call that
              // never answers leaves "measuring…" only that long.
              const usage = await Reflect.apply(contextUsage, session, [{ sessionID: sample.sessionId, topItems: 1 }, { signal: AbortSignal.timeout(15_000) }])
              return isUsage(usage) ? usage : undefined
            } catch {
              return undefined
            }
          }),
        )
      } catch {
        // Whatever the client is, standing answers: the page shows what it measured.
        return samples.map(() => undefined)
      }
    },
  }
}

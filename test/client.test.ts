import { describe, expect, it } from "vitest"
import { OpenCode } from "@opencode/client"
import { createLens, errorCode } from "../src/tui/client"
import { RPC_ID } from "../src/shared/contract"

type Recorded = { method?: string; url: string; body: unknown }

/** The real client of OpenCode, over a fetch that records every request. */
function recordingClient(requests: Recorded[], status = 200, payload: unknown = { output: { ok: true } }) {
  const json = (s: number, v: unknown) =>
    new Response(JSON.stringify(v), { status: s, headers: { "content-type": "application/json" } })
  return OpenCode.make({
    baseUrl: "http://127.0.0.1:1/",
    fetch: async (url, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body
      requests.push({ method: init?.method, url: String(url), body })
      return json(status, payload)
    },
  })
}

describe("createLens against the real client", () => {
  it("reaches the server, and carries the directory in the query", async () => {
    const requests: Recorded[] = []
    const lens = createLens(recordingClient(requests), "/home/u/code/alpha")
    await lens.report("7d")
    await lens.summary()
    expect(requests).toHaveLength(2)
    const [reportReq, summaryReq] = requests
    expect(reportReq.url).toContain("/api/rpc/usage-lens/report")
    expect(summaryReq.url).toContain("/api/rpc/usage-lens/summary")
    for (const r of [reportReq, summaryReq]) {
      expect(decodeURIComponent(r.url.split("?")[1] ?? "")).toBe("location[directory]=/home/u/code/alpha")
    }
    expect(reportReq.body).toEqual({ input: { period: "7d" } })
    expect(summaryReq.body).toEqual({ input: {} })
  })
  it("a lens without a directory sends no location", async () => {
    const requests: Recorded[] = []
    const lens = createLens(recordingClient(requests))
    await lens.summary()
    expect(requests).toHaveLength(1)
    expect(decodeURIComponent(requests[0].url)).not.toContain("location")
  })
  it("a 400 with a code rejects with that code", async () => {
    const requests: Recorded[] = []
    const lens = createLens(recordingClient(requests, 400, { type: "db_not_found", message: "no database" }))
    await expect(lens.report("7d")).rejects.toSatisfy((e) => errorCode(e) === "db_not_found")
    expect(requests[0].url).toContain("/api/rpc/usage-lens/report")
  })
  it("sends sessionId when given and omits it when absent or empty", async () => {
    const requests: Recorded[] = []
    const lens = createLens(recordingClient(requests))
    await lens.report("all", "ses_r1")
    await lens.report("24h", "")
    await lens.report("24h", undefined)
    expect(requests.map((r) => r.body)).toEqual([
      { input: { period: "all", sessionId: "ses_r1" } },
      { input: { period: "24h" } },
      { input: { period: "24h" } },
    ])
    for (const r of requests.slice(1)) {
      expect(Object.hasOwn((r.body as { input: object }).input, "sessionId")).toBe(false)
    }
  })
})

describe("createLens", () => {
  it("calls the server with the definition", async () => {
    const calls: unknown[] = []
    const client = { rpc: (definition: unknown) => { calls.push(definition); return { report: async (i: unknown) => ({ got: i }), summary: async () => ({ ok: true }) } } }
    const lens = createLens(client)
    expect(await lens.report("7d")).toEqual({ got: { period: "7d" } })
    expect(await lens.report("all", "ses_r1")).toEqual({ got: { period: "all", sessionId: "ses_r1" } })
    const empty = (await lens.report("24h", "")) as unknown as { got: Record<string, unknown> }
    expect(empty).toEqual({ got: { period: "24h" } })
    expect(Object.hasOwn(empty.got, "sessionId")).toBe(false)
    expect(await lens.summary()).toEqual({ ok: true })
    expect((calls[0] as { id: string }).id).toBe(RPC_ID)
  })
  it("fails at call time without rpc on the client", async () => {
    await expect(createLens({}).report("7d")).rejects.toThrow("rpc_unavailable")
  })
  it("retries once when the plugin is still loading", async () => {
    let calls = 0
    const api = { report: async () => { calls++; if (calls === 1) throw { type: "rpc.unavailable", message: "loading" }; return { ok: true } }, summary: async () => ({}) }
    const lens = createLens({ rpc: () => api })
    expect(await lens.report("7d")).toEqual({ ok: true })
    expect(calls).toBe(2)
  })
  it("gives up after the retry", async () => {
    let calls = 0
    const api = { report: async () => { calls++; throw { type: "rpc.unavailable", message: "loading" } }, summary: async () => ({}) }
    await expect(createLens({ rpc: () => api }).report("7d")).rejects.toSatisfy((e) => errorCode(e) === "rpc_unavailable")
    expect(calls).toBe(2)
  })
})
describe("errorCode", () => {
  it("reads the code from every plausible shape", () => {
    expect(errorCode({ type: "db_not_found", message: "x" })).toBe("db_not_found")
    expect(errorCode({ data: { type: "too_slow" } })).toBe("too_slow")
    expect(errorCode(Object.assign(new Error("x"), { type: "db_schema_changed" }))).toBe("db_schema_changed")
    expect(errorCode(new Error("rpc_unavailable"))).toBe("rpc_unavailable")
    expect(errorCode("boom")).toBe("unknown")
    expect(errorCode(undefined)).toBe("unknown")
    expect(errorCode({ type: "rpc.unavailable", message: "x" })).toBe("rpc_unavailable")
  })
})

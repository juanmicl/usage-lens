import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { OpenCode } from "@opencode/client"
import { createLens, errorCode } from "../src/tui/client"
import { RPC_ID } from "../src/shared/contract"

type Recorded = { method?: string; url: string; body: unknown; signal?: unknown }

/** The real client of OpenCode, over a fetch that records every request. */
function recordingClient(requests: Recorded[], status = 200, payload: unknown = { output: { ok: true } }) {
  const json = (s: number, v: unknown) =>
    new Response(JSON.stringify(v), { status: s, headers: { "content-type": "application/json" } })
  return OpenCode.make({
    baseUrl: "http://127.0.0.1:1/",
    fetch: async (url, init) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body
      requests.push({ method: init?.method, url: String(url), body, signal: init?.signal })
      return json(status, payload)
    },
  })
}

/** The real client of OpenCode, over a fetch that records every request and answers by the path of the URL. */
function routingClient(requests: Recorded[], route: (path: string) => Response) {
  return OpenCode.make({
    baseUrl: "http://127.0.0.1:1/",
    fetch: async (url, init) => {
      requests.push({ method: init?.method, url: String(url), body: init?.body, signal: init?.signal })
      return route(new URL(String(url)).pathname)
    },
  })
}
const usagePayload = (id: string) => new Response(JSON.stringify({ data: { sessionID: id, prompt: { source: "live", system: [{ label: "Agent prompt: build", source: "agent/build", tokens: 25 }], tools: [] } } }), { status: 200, headers: { "content-type": "application/json" } })
const samples = [{ agent: "build", sessionId: "ses_a", steps: 3 }, { agent: "fixer", sessionId: "ses_b", steps: 1 }]

describe("createLens against the real client", () => {
  it("reaches the server, and carries the directory in the query", async () => {
    const requests: Recorded[] = []
    const lens = createLens(recordingClient(requests), "/home/u/code/alpha")
    await lens.report("7d")
    expect(requests).toHaveLength(1)
    const reportReq = requests[0]
    expect(reportReq.url).toContain("/api/rpc/usage-lens/report")
    expect(decodeURIComponent(reportReq.url.split("?")[1] ?? "")).toBe("location[directory]=/home/u/code/alpha")
    expect(reportReq.body).toEqual({ input: { period: "7d" } })
  })
  it("a lens without a directory sends no location", async () => {
    const requests: Recorded[] = []
    const lens = createLens(recordingClient(requests))
    await lens.report("24h")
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
    const client = { rpc: (definition: unknown) => { calls.push(definition); return { report: async (i: unknown) => ({ got: i }) } } }
    const lens = createLens(client)
    expect(await lens.report("7d")).toEqual({ got: { period: "7d" } })
    expect(await lens.report("all", "ses_r1")).toEqual({ got: { period: "all", sessionId: "ses_r1" } })
    const empty = (await lens.report("24h", "")) as unknown as { got: Record<string, unknown> }
    expect(empty).toEqual({ got: { period: "24h" } })
    expect(Object.hasOwn(empty.got, "sessionId")).toBe(false)
    expect((calls[0] as { id: string }).id).toBe(RPC_ID)
  })
  it("fails at call time without rpc on the client", async () => {
    await expect(createLens({}).report("7d")).rejects.toThrow("rpc_unavailable")
  })
  it("retries once when the plugin is still loading", async () => {
    let calls = 0
    const api = { report: async () => { calls++; if (calls === 1) throw { type: "rpc.unavailable", message: "loading" }; return { ok: true } } }
    const lens = createLens({ rpc: () => api })
    expect(await lens.report("7d")).toEqual({ ok: true })
    expect(calls).toBe(2)
  })
  it("gives up after the retry", async () => {
    let calls = 0
    const api = { report: async () => { calls++; throw { type: "rpc.unavailable", message: "loading" } } }
    await expect(createLens({ rpc: () => api }).report("7d")).rejects.toSatisfy((e) => errorCode(e) === "rpc_unavailable")
    expect(calls).toBe(2)
  })
})
describe("the standing cost through the real client", () => {
  it("asks the usage of the context of each sample, and nothing else", async () => {
    const requests: Recorded[] = []
    const lens = createLens(routingClient(requests, (path) => usagePayload(path)))
    const usages = await lens.standing(samples)
    expect(requests.map((r) => r.method)).toEqual(["GET", "GET"])
    expect(requests[0].url).toContain("/api/experimental/session/ses_a/context/usage")
    expect(requests[1].url).toContain("/api/experimental/session/ses_b/context/usage")
    for (const r of requests) {
      const query = decodeURIComponent(r.url.split("?")[1] ?? "")
      expect(query).toContain("topItems=1")
      expect(query).not.toContain("includeText")
    }
    expect(requests.every((r) => r.body === undefined)).toBe(true)
    expect(usages[0]?.prompt.system?.[0].tokens).toBe(25)
  })
  it("pins the fifteen seconds of the two calls, at the sites where they are passed", () => {
    const src = readFileSync(new URL("../src/tui/client.ts", import.meta.url), "utf8")
    expect([...src.matchAll(/AbortSignal\.timeout\((\d[\d_]*)\)/g)].map((m) => Number(m[1].replace(/_/g, "")))).toEqual([15_000, 15_000])
  })
  it("gives every usage call a timeout, so a call that never answers gives up", async () => {
    const requests: Recorded[] = []
    await createLens(routingClient(requests, (path) => usagePayload(path))).standing(samples)
    for (const r of requests) expect(r.signal, r.url).toBeInstanceOf(AbortSignal)
  })
  it("sends no location for this call, with a directory or without", async () => {
    const requests: Recorded[] = []
    await createLens(routingClient(requests, (path) => usagePayload(path)), "/home/u/code/alpha").standing(samples.slice(0, 1))
    expect(decodeURIComponent(requests[0].url)).not.toContain("location")
  })
  it("answers undefined for a call that fails", async () => {
    const lens = createLens(routingClient([], (path) => path.includes("ses_b") ? new Response(JSON.stringify({ type: "not_found", message: "no such session" }), { status: 404, headers: { "content-type": "application/json" } }) : usagePayload("ses_a")))
    const usages = await lens.standing(samples)
    expect(usages[0]?.prompt.system).toHaveLength(1)
    expect(usages[1]).toBeUndefined()
  })
  it("answers undefined for an answer of another shape", async () => {
    const json = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } })
    for (const data of [{ prompt: { source: "live" } }, {}, { prompt: { system: "no", tools: [] } }, null]) {
      const lens = createLens(routingClient([], () => json(data)))
      expect(await lens.standing(samples.slice(0, 1))).toEqual([undefined])
    }
  })
  it("answers undefined for a client that refuses to say what it is", async () => {
    const lens = createLens({ get experimental() { throw new Error("boom") } } as unknown as object)
    expect(await lens.standing(samples.slice(0, 1))).toEqual([undefined])
  })
  it("asks nothing with no sample, and answers undefined with no call to make", async () => {
    const requests: Recorded[] = []
    expect(await createLens(routingClient(requests, (path) => usagePayload(path))).standing([])).toEqual([])
    expect(requests).toHaveLength(0)
    expect(await createLens({}).standing(samples.slice(0, 1))).toEqual([undefined])
  })
})
describe("lens.skills against the real client", () => {
  const skillPayload = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
  const catalog = [{ id: "alpha", name: "Alpha", description: "does things", content: "...", path: "/w/alpha", autoinvoke: false }, { id: "beta", name: "Beta" }]
  it("asks /api/skill, with the directory in the query, and keeps only id, name, description and autoinvoke", async () => {
    const requests: Recorded[] = []
    const lens = createLens(routingClient(requests, () => skillPayload({ location: { directory: "/w" }, data: catalog })), "/home/u/code/alpha")
    expect(await lens.skills()).toStrictEqual([{ id: "alpha", name: "Alpha", description: "does things", autoinvoke: false }, { id: "beta", name: "Beta", description: undefined }])
    expect(requests).toHaveLength(1)
    expect(requests[0].method).toBe("GET")
    expect(requests[0].url).toContain("/api/skill")
    expect(decodeURIComponent(requests[0].url.split("?")[1] ?? "")).toBe("location[directory]=/home/u/code/alpha")
    expect(requests[0].signal).toBeInstanceOf(AbortSignal)
  })
  it("sends no location without a directory, and reads a bare array too", async () => {
    const requests: Recorded[] = []
    const lens = createLens(routingClient(requests, () => skillPayload(catalog)))
    expect(await lens.skills()).toStrictEqual([{ id: "alpha", name: "Alpha", description: "does things", autoinvoke: false }, { id: "beta", name: "Beta", description: undefined }])
    expect(decodeURIComponent(requests[0].url)).not.toContain("location")
  })
  it("answers an empty list when the call fails, the payload is of another shape, or the client has no skills", async () => {
    const error = () => new Response(JSON.stringify({ type: "internal" }), { status: 500, headers: { "content-type": "application/json" } })
    for (const body of [{ data: "no" }, { data: [{ id: 1, name: "x" }, { id: "a" }, null] }, { location: {} }, null]) {
      expect(await createLens(routingClient([], () => skillPayload(body))).skills()).toEqual([])
    }
    expect(await createLens(routingClient([], error)).skills()).toEqual([])
    expect(await createLens({}).skills()).toEqual([])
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

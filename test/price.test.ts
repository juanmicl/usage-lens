import { describe, expect, it } from "vitest"
import { baseCost, costAt, priceIndex, priceOf, pricesOf, type ModelCost } from "../src/shared/price"

const cost = (input: number, output: number, cacheRead: number, cacheWrite: number, tierSize?: number): ModelCost => ({ input, output, cacheRead, cacheWrite, ...(tierSize === undefined ? {} : { tierSize }) })
const tokens = (input: number, output = 0, reasoning = 0, cacheRead = 0, cacheWrite = 0) => ({ input, output, reasoning, cacheRead, cacheWrite })
// What the catalog answers: a cost carries `cache: { read, write }` and a tier `{ type: "context", size }`.
const rawCost = (input: number, output: number, read: number, write: number, size?: number) => ({ input, output, cache: { read, write }, ...(size === undefined ? {} : { tier: { type: "context", size } }) })
const rawModel = (providerID: unknown, id: unknown, cost: unknown[], modelID: unknown = id) => ({ providerID, id, modelID, cost })

describe("pricesOf", () => {
  it("keeps what prices a step, and leaves out a cost it cannot read", () => {
    expect(pricesOf([
      rawModel("prov", "m", [rawCost(1, 2, 0.1, 1), rawCost(2, 3, 0.2, 2, 200_000)]),
      rawModel("prov", "odd", [rawCost(1, 2, Number.NaN, 1), "not a cost"]),
      rawModel("prov", "alias", [rawCost(5, 6, 0.5, 5)], "raw"),
      rawModel("prov", "no-id", [rawCost(1, 1, 0, 1)], 7),
      rawModel(7, "x", [rawCost(1, 1, 0, 1)]),
      null,
    ])).toEqual([
      { provider: "prov", id: "m", modelId: "m", costs: [cost(1, 2, 0.1, 1), cost(2, 3, 0.2, 2, 200_000)] },
      { provider: "prov", id: "odd", modelId: "odd", costs: [] },
      { provider: "prov", id: "alias", modelId: "raw", costs: [cost(5, 6, 0.5, 5)] },
      { provider: "prov", id: "no-id", modelId: "no-id", costs: [cost(1, 1, 0, 1)] },
    ])
    expect(pricesOf(undefined)).toEqual([])
    expect(pricesOf({ data: [] })).toEqual([])
  })
  it("leaves a model without a price at the boundary of trust: no array, no cache, a negative or an infinite price", () => {
    expect(pricesOf([
      rawModel("prov", "str", "not an array" as unknown as unknown[]),
      rawModel("prov", "no-cache", [{ input: 1, output: 2 }]),
      rawModel("prov", "neg", [rawCost(-1, 2, 0.1, 1)]),
      rawModel("prov", "inf", [rawCost(Number.POSITIVE_INFINITY, 2, 0.1, 1)]),
    ])).toEqual([
      { provider: "prov", id: "str", modelId: "str", costs: [] },
      { provider: "prov", id: "no-cache", modelId: "no-cache", costs: [] },
      { provider: "prov", id: "neg", modelId: "neg", costs: [] },
      { provider: "prov", id: "inf", modelId: "inf", costs: [] },
    ])
  })
})

describe("costAt", () => {
  it("takes the tier of the context, and the cost without a tier under the first", () => {
    const costs = [cost(1.25, 10, 0.125, 1.5625), cost(2.5, 15, 0.25, 3.125, 200_000)]
    expect(costAt(costs, 199_999)).toBe(costs[0])
    expect(costAt(costs, 200_000)).toBe(costs[1])
    expect(costAt(costs, 1e9)).toBe(costs[1])
  })
  it("answers undefined under every tier, and without a cost", () => {
    expect(costAt([cost(2.5, 15, 0.25, 3.125, 200_000)], 1_000)).toBeUndefined()
    expect(costAt([], 1_000)).toBeUndefined()
  })
  it("reads a tier of size 0 as a tier, from a context of 0", () => {
    const zero = cost(1, 2, 0.1, 1, 0)
    expect(costAt([zero], 0)).toBe(zero)
  })
})

describe("baseCost", () => {
  it("takes the cost without a tier, else the tier of the smallest size, whatever a tier of size 0", () => {
    const flat = cost(1, 2, 0.1, 1)
    expect(baseCost([cost(9, 9, 0.9, 9, 0), flat])).toBe(flat)
    expect(baseCost([cost(3, 3, 0.3, 3, 1_000), cost(9, 9, 0.9, 9, 200_000)])).toEqual(cost(3, 3, 0.3, 3, 1_000))
    expect(baseCost([])).toBeUndefined()
  })
})

describe("priceOf", () => {
  it("prices the five counters, the reasoning as output", () => {
    const c = cost(3, 15, 0.3, 3.75)
    expect(priceOf(tokens(1_000_000), c)).toBe(3)
    expect(priceOf(tokens(0, 1_000_000), c)).toBe(15)
    expect(priceOf(tokens(0, 0, 200_000), c)).toBe(3)
    expect(priceOf(tokens(0, 0, 0, 1_000_000), c)).toBe(0.3)
    expect(priceOf(tokens(0, 0, 0, 0, 1_000_000), c)).toBe(3.75)
    expect(priceOf(tokens(1_000, 2_000, 500, 3_000, 4_000), cost(1, 10, 0.5, 2))).toBeCloseTo(0.001 + 0.025 + 0.0015 + 0.008, 12)
  })
  it("prices at zero when every price is zero", () => {
    expect(priceOf(tokens(1_000_000, 1_000_000, 0, 1_000_000, 1_000_000), cost(0, 0, 0, 0))).toBe(0)
  })
})

describe("priceIndex", () => {
  it("meets a model by provider and id, then by provider and modelID, never blind to the provider", () => {
    const lookup = priceIndex([
      { provider: "a", id: "m", modelId: "m", costs: [cost(1, 1, 0, 1)] },
      { provider: "b", id: "m", modelId: "m", costs: [cost(2, 1, 0, 1)] },
      { provider: "a", id: "alias", modelId: "raw", costs: [cost(5, 1, 0, 1)] },
      { provider: "a", id: "none", modelId: "none", costs: [] },
    ])
    expect(lookup("a", "m")).toEqual([cost(1, 1, 0, 1)])
    expect(lookup("b", "m#max")).toEqual([cost(2, 1, 0, 1)])   // the variant is not read
    expect(lookup("a", "raw")).toEqual([cost(5, 1, 0, 1)])     // by modelID, inside the provider
    expect(lookup("c", "raw")).toBeUndefined()
    expect(lookup("c", "m")).toBeUndefined()
    expect(lookup("a", "none")).toBeUndefined()
    expect(lookup("?", "?")).toBeUndefined()
    // An id that collides with a modelID keeps its own price, and a model without a cost stays without one.
    const collided = priceIndex([
      { provider: "a", id: "raw", modelId: "raw", costs: [cost(1, 1, 0, 1)] },
      { provider: "a", id: "alias", modelId: "raw", costs: [cost(5, 1, 0, 1)] },
    ])
    expect(collided("a", "raw")).toEqual([cost(1, 1, 0, 1)])
    const empty = priceIndex([
      { provider: "a", id: "raw", modelId: "raw", costs: [] },
      { provider: "a", id: "alias", modelId: "raw", costs: [cost(5, 1, 0, 1)] },
    ])
    expect(empty("a", "raw")).toBeUndefined()
  })
  it("prices a step at the price of the maker when its provider does not sell its model by the token", () => {
    const plan = cost(0, 0, 0, 0)
    const lookup = priceIndex([
      { provider: "zai-coding-plan", id: "glm-5.4", modelId: "glm-5.4", costs: [plan] },
      { provider: "zai-coding-plan", id: "glm-5.3-flash", modelId: "glm-5.3-flash", costs: [plan] },
      { provider: "zai", id: "glm-5.4", modelId: "glm-5.4", costs: [cost(1.4, 4.4, 0.26, 0)] },
      { provider: "zai", id: "flash", modelId: "glm-5.3-flash", costs: [cost(0.15, 0.5, 0.03, 0)] },
      { provider: "zai", id: "glm-4.6", modelId: "glm-4.6", costs: [cost(0.6, 2.2, 0.11, 0)] },
      { provider: "zai-coding-plan", id: "glm-4.6", modelId: "glm-4.6", costs: [cost(2, 8, 0.4, 0)] },
      { provider: "alibaba", id: "glm-5.4", modelId: "glm-5.4", costs: [cost(1.4, 4.4, 0.28, 0)] },
      { provider: "alibaba-token-plan", id: "glm-5.4", modelId: "glm-5.4", costs: [plan] },
      { provider: "alibaba-token-plan-cn", id: "glm-5.4", modelId: "glm-5.4", costs: [plan] },
      { provider: "zhipuai", id: "glm-5.4", modelId: "glm-5.4", costs: [cost(1.19516, 4.18306, 0.29879, 0)] },
      { provider: "volcengine-coding-plan", id: "glm-5.4", modelId: "glm-5.4", costs: [plan] },
      { provider: "ollama", id: "glm-5.4", modelId: "glm-5.4", costs: [plan] },
      { provider: "ollama-cloud", id: "glm-5.4", modelId: "glm-5.4", costs: [cost(1.4, 4.4, 0.26, 0)] },
    ])
    expect(lookup("zai-coding-plan", "glm-5.4#max")).toEqual([cost(1.4, 4.4, 0.26, 0)])   // the maker heads the provider at a hyphen; the variant is not read
    expect(lookup("zai-coding-plan", "glm-5.3-flash")).toEqual([cost(0.15, 0.5, 0.03, 0)]) // by modelID under the maker
    expect(lookup("alibaba-token-plan-cn", "glm-5.4")).toEqual([cost(1.4, 4.4, 0.28, 0)])  // a plan over a plan: the longest id that sells
    expect(lookup("zhipuai", "glm-5.4")).toEqual([cost(1.19516, 4.18306, 0.29879, 0)])    // the price of the provider of the step wins
    expect(lookup("zai-coding-plan", "glm-4.6")).toEqual([cost(2, 8, 0.4, 0)])             // its own price wins over a cheaper maker
    expect(lookup("alibaba", "glm-5.4")).toEqual([cost(1.4, 4.4, 0.28, 0)])
    expect(lookup("volcengine-coding-plan", "glm-5.4")).toBeUndefined()                     // no maker sells it
    expect(lookup("ollama", "glm-5.4")).toBeUndefined()                                    // a seller is never taken from below
  })
  it("gives the price of the maker to a model the provider of the step does not list", () => {
    const lookup = priceIndex([
      { provider: "zai-coding-plan", id: "glm-5.4", modelId: "glm-5.4", costs: [cost(0, 0, 0, 0)] },
      { provider: "zai", id: "glm-4.6", modelId: "glm-4.6", costs: [cost(0.6, 2.2, 0.11, 0)] },
    ])
    expect(lookup("zai-coding-plan", "glm-4.6")).toEqual([cost(0.6, 2.2, 0.11, 0)])
    expect(lookup("other-plan", "glm-4.6")).toBeUndefined()
  })
  it("finds the maker among the sellers given apart, when the catalog of the step holds only its provider", () => {
    const plan = { provider: "zai-coding-plan", id: "glm-5.4", modelId: "glm-5.4", costs: [cost(0, 0, 0, 0)] }
    const zai = { provider: "zai", id: "glm-5.4", modelId: "glm-5.4", costs: [cost(1.4, 4.4, 0.26, 0)] }
    expect(priceIndex([plan], [zai])("zai-coding-plan", "glm-5.4#max")).toEqual([cost(1.4, 4.4, 0.26, 0)])
    expect(priceIndex([plan])("zai-coding-plan", "glm-5.4")).toBeUndefined()
    expect(priceIndex([plan], [zai])("zai", "glm-5.4")).toBeUndefined()  // the sellers never price the provider of the step
  })
})

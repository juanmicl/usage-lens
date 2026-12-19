// The price of one step at the list price of its model (issue #7).
// Pure: types only, no SDK and no catalog reading at run time.
import type { Tokens } from "./contract"

/** One price of a model, in dollars per million tokens; `tierSize` is the size of context from which it applies. */
export type ModelCost = { tierSize?: number; input: number; output: number; cacheRead: number; cacheWrite: number }
/** A model of the catalog, reduced to what prices a step. */
export type ModelPrice = { provider: string; id: string; modelId: string; costs: ModelCost[] }
/** The costs of a model, by provider and by the key of its model (`id`, or `id#variant`); undefined without a price. */
export type PriceLookup = (provider: string, model: string) => ModelCost[] | undefined

const nonNegative = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined)

const costOf = (raw: unknown): ModelCost | undefined => {
  if (typeof raw !== "object" || raw === null) return undefined
  const r = raw as Record<string, unknown>
  const input = nonNegative(r.input)
  const output = nonNegative(r.output)
  const cache = typeof r.cache === "object" && r.cache !== null ? (r.cache as Record<string, unknown>) : undefined
  const cacheRead = nonNegative(cache?.read)
  const cacheWrite = nonNegative(cache?.write)
  if (input === undefined || output === undefined || cacheRead === undefined || cacheWrite === undefined) return undefined
  const cost: ModelCost = { input, output, cacheRead, cacheWrite }
  const tier = typeof r.tier === "object" && r.tier !== null ? (r.tier as Record<string, unknown>) : undefined
  const tierSize = tier?.type === "context" ? nonNegative(tier.size) : undefined
  if (tierSize !== undefined) cost.tierSize = tierSize
  return cost
}

/** The models of a catalog as OpenCode answers it, kept to their prices. A cost that is not four finite prices of 0 or more is left out. */
export function pricesOf(catalog: unknown): ModelPrice[] {
  if (!Array.isArray(catalog)) return []
  const prices: ModelPrice[] = []
  for (const raw of catalog) {
    if (typeof raw !== "object" || raw === null) continue
    const m = raw as Record<string, unknown>
    if (typeof m.providerID !== "string" || typeof m.id !== "string") continue
    const costs = Array.isArray(m.cost) ? m.cost.map(costOf).filter((c): c is ModelCost => c !== undefined) : []
    prices.push({ provider: m.providerID, id: m.id, modelId: typeof m.modelID === "string" ? m.modelID : m.id, costs })
  }
  return prices
}

/** The lookup of a catalog: by provider and id, else by provider and `modelID`, never blind to the provider. The variant of the key is not read. A step of a provider that does not sell its model by the token takes the price of the maker: the longest seller whose id heads its own at a hyphen. `sellers` are other entries of the catalog (every provider, active or not): only the makers are looked for in them. */
export function priceIndex(prices: readonly ModelPrice[], sellers: readonly ModelPrice[] = []): PriceLookup {
  const key = (provider: string, model: string): string => `${provider}\u0000${model}`
  const byId = new Map<string, ModelCost[]>()
  const byModelId = new Map<string, ModelCost[]>()
  // Every entry that sells by the token, by the key of its model, in the order of the catalog.
  const sellersOf = new Map<string, { provider: string; costs: ModelCost[] }[]>()
  const sells = (costs: ModelCost[]): boolean => costs.some((c) => c.input > 0 || c.output > 0 || c.cacheRead > 0 || c.cacheWrite > 0)
  const keep = (p: ModelPrice) => {
    if (!sells(p.costs)) return
    const seller = { provider: p.provider, costs: p.costs }
    for (const k of p.id === p.modelId ? [p.id] : [p.id, p.modelId]) {
      const list = sellersOf.get(k)
      if (list) list.push(seller)
      else sellersOf.set(k, [seller])
    }
  }
  // The price of the provider of the step is read in `prices` alone; the sellers only host the makers.
  for (const p of prices) {
    // A model without a cost keeps its key, so an alias cannot price it through modelId.
    byId.set(key(p.provider, p.id), p.costs)
    byModelId.set(key(p.provider, p.modelId), p.costs)
    keep(p)
  }
  for (const p of sellers) keep(p)
  // The variant is not part of the catalog key: a step names `id#variant`, the catalog only `id`.
  return (provider, model) => {
    const m = model.split("#")[0]
    const k = key(provider, m)
    const own = byId.get(k) ?? byModelId.get(k)
    if (own !== undefined && sells(own)) return own
    // Two sellers of the same length that head a provider are the same id: the first in the catalog wins.
    let maker: { provider: string; costs: ModelCost[] } | undefined
    for (const s of sellersOf.get(m) ?? []) {
      if (!provider.startsWith(s.provider + "-")) continue
      if (maker === undefined || s.provider.length > maker.provider.length) maker = s
    }
    return maker?.costs
  }
}

/** The cost for a context of `context` tokens: the tier with the largest size not above it; the cost without a tier otherwise; undefined when there is none. */
export function costAt(costs: readonly ModelCost[], context: number): ModelCost | undefined {
  let tier: ModelCost | undefined
  let tierSize = -1
  let flat: ModelCost | undefined
  for (const c of costs) {
    if (c.tierSize === undefined) flat = c
    else if (c.tierSize <= context && c.tierSize > tierSize) {
      tier = c
      tierSize = c.tierSize
    }
  }
  return tier ?? flat
}

/** The base rate of a model: its cost without a tier, else the tier of the smallest size; undefined without one. */
export function baseCost(costs: readonly ModelCost[]): ModelCost | undefined {
  let flat: ModelCost | undefined
  let tier: ModelCost | undefined
  let smallest = Infinity
  for (const c of costs) {
    if (c.tierSize === undefined) flat = c
    else if (c.tierSize < smallest) {
      tier = c
      smallest = c.tierSize
    }
  }
  return flat ?? tier
}

/** What the tokens of a step cost at one cost, in dollars: the reasoning at the price of the output. */
export function priceOf(tokens: Tokens, cost: ModelCost): number {
  return (tokens.input * cost.input + (tokens.output + tokens.reasoning) * cost.output + tokens.cacheRead * cost.cacheRead + tokens.cacheWrite * cost.cacheWrite) / 1_000_000
}

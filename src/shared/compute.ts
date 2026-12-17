// The computation: loaded rows in, report out (spec 5, Computation). Pure: no I/O and
// no clock, the caller passes `now`. Steps arrive already filtered by time.
import { PERIOD_MS, STANDING_TARGET, type ListCost, type Report, type ReportPeriod, type ReportSession, type SamplePrice, type Share, type SourceRow, type Tokens, type Totals } from "./contract"
import { recommend, type RecommendStats } from "./recommend"
import { baseCost, costAt, priceOf, type PriceLookup } from "./price"

export type SessionRow = { id: string; parentId: string | null; projectId: string; agent: string; title: string; timeCreated: number | null; timeUpdated: number | null }
export type StepRow = { sessionId: string; time: number; agent: string; model: string; provider: string; tokens: Tokens } // provider: as the message names it, "?" without one
export type ItemRow = { sessionId: string; time: number; kind: "tool" | "prompt" | "subagent-result" | "notice"; name: string; size: number }
export type Rows = {
  sessions: SessionRow[]
  steps: StepRow[]
  items: ItemRow[]
  compactions: { sessionId: string; time: number }[]
  projectName: (projectId: string) => string
}

const zeroTokens = (): Tokens => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
const addTokens = (a: Tokens, b: Tokens): void => {
  a.input += b.input
  a.output += b.output
  a.reasoning += b.reasoning
  a.cacheRead += b.cacheRead
  a.cacheWrite += b.cacheWrite
}
const sumTokens = (t: Tokens): number => t.input + t.output + t.reasoning + t.cacheRead + t.cacheWrite
const shareOf = (t: Tokens, periodTokens: number): number => (periodTokens === 0 ? 0 : sumTokens(t) / periodTokens)

// Root of each session: walk to the parent while it exists in `sessions` and
// was not visited on that walk. A missing parent leaves the session as its
// own root. When the next parent was already visited the walk stops there and
// makes that parent the root: every member of a cycle roots itself, and a
// chain that runs into a cycle joins the first member it reaches.
function resolveRoots(sessions: SessionRow[]): Map<string, string> {
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const roots = new Map<string, string>()
  for (const s of sessions) {
    let current = s.id
    const visited = new Set([current])
    for (;;) {
      const parent = byId.get(current)?.parentId
      if (parent == null || !byId.has(parent)) break
      if (visited.has(parent)) { current = parent; break }
      current = parent
      visited.add(parent)
    }
    roots.set(s.id, current)
  }
  return roots
}

// Totals: plain sums over the steps; conversations are the distinct roots of
// the sessions with steps; subagents are sessions with steps whose parent
// exists; last5h is the token burn rate (sum of the five counters) over the
// last five hours.
function totalsOf(rows: Rows, now: number, roots: Map<string, string>, stepSessions: Set<string>, grand: Tokens, cost?: ListCost): Totals {
  let subagents = 0
  const rootsWithSteps = new Set<string>()
  for (const s of rows.sessions) {
    if (!stepSessions.has(s.id)) continue
    rootsWithSteps.add(roots.get(s.id)!)
    if (s.parentId !== null && roots.has(s.parentId)) subagents += 1
  }
  let last5h = 0
  const since = now - 18_000_000
  for (const st of rows.steps) if (st.time >= since) last5h += sumTokens(st.tokens)
  return {
    tokens: grand,
    steps: rows.steps.length,
    conversations: rootsWithSteps.size,
    subagents,
    last5h: { tokens: last5h, perHour: last5h / 5 },
    ...(cost ? { cost } : {}),
  }
}

// One share table (by agent or by model): distinct sessions and step and
// token sums per key, largest first. The cost of a row is the sum of the
// priced steps under it, and is left out when no step of the row has a price.
function shareTable(steps: StepRow[], keyOf: (st: StepRow) => string, periodTokens: number, priced?: Map<StepRow, number | null>): Share[] {
  const acc = new Map<string, { sessions: Map<string, number>; steps: number; tokens: Tokens; usd: number; hasCost: boolean }>()
  for (const st of steps) {
    const key = keyOf(st)
    const a = acc.get(key) ?? { sessions: new Map<string, number>(), steps: 0, tokens: zeroTokens(), usd: 0, hasCost: false }
    a.sessions.set(st.sessionId, (a.sessions.get(st.sessionId) ?? 0) + 1)
    a.steps += 1
    addTokens(a.tokens, st.tokens)
    const usd = priced?.get(st)
    if (usd != null) { a.usd += usd; a.hasCost = true }
    acc.set(key, a)
  }
  return [...acc.entries()]
    .map(([key, a]): Share => {
      let sample = "", best = 0
      for (const [id, n] of a.sessions) if (n > best || (n === best && id < sample)) { sample = id; best = n }
      return { key, sample, sessions: a.sessions.size, steps: a.steps, tokens: a.tokens, share: shareOf(a.tokens, periodTokens), ...(a.hasCost ? { cost: a.usd } : {}) }
    })
    .sort((a, b) => sumTokens(b.tokens) - sumTokens(a.tokens))
}

// Conversations: the sessions with steps of one tree, under the root's id,
// title and project; the agents of the steps, sorted and distinct; the five
// largest by tokens. The cost is the sum of the priced steps of the tree,
// left out when the tree holds no priced step.
function conversationsOf(rows: Rows, roots: Map<string, string>, stepSessions: Set<string>, periodTokens: number, priced?: Map<StepRow, number | null>): Report["conversations"] {
  const byId = new Map(rows.sessions.map((s) => [s.id, s]))
  const convs = new Map<string, { sessions: number; agents: Set<string>; tokens: Tokens; usd: number; hasCost: boolean }>()
  for (const s of rows.sessions) {
    if (!stepSessions.has(s.id)) continue
    const root = roots.get(s.id)!
    const c = convs.get(root) ?? { sessions: 0, agents: new Set<string>(), tokens: zeroTokens(), usd: 0, hasCost: false }
    c.sessions += 1
    convs.set(root, c)
  }
  for (const st of rows.steps) {
    const root = roots.get(st.sessionId)
    const c = root !== undefined ? convs.get(root) : undefined
    if (!c) continue
    c.agents.add(st.agent)
    addTokens(c.tokens, st.tokens)
    const usd = priced?.get(st)
    if (usd != null) { c.usd += usd; c.hasCost = true }
  }
  return [...convs.entries()]
    .map(([root, c]) => {
      const session = byId.get(root)!
      return { id: root, title: session.title, project: rows.projectName(session.projectId), projectId: session.projectId, sessions: c.sessions, agents: [...c.agents].sort(), tokens: c.tokens, share: shareOf(c.tokens, periodTokens), ...(c.hasCost ? { cost: c.usd } : {}) }
    })
    .sort((a, b) => sumTokens(b.tokens) - sumTokens(a.tokens))
    .slice(0, 5)
}

// Fixed cost: the context of the first step (by time: input + cache read +
// cache write) of every session created within the period; median per agent,
// ordered by agent name.
function fixedCostOf(rows: Rows, from: number, to: number): Report["fixedCost"] {
  const first = new Map<string, StepRow>()
  for (const st of rows.steps) {
    const cur = first.get(st.sessionId)
    if (cur === undefined || st.time < cur.time) first.set(st.sessionId, st)
  }
  const contexts = new Map<string, number[]>()
  for (const s of rows.sessions) {
    if (s.timeCreated === null || s.timeCreated < from || s.timeCreated >= to) continue
    const step = first.get(s.id)
    if (step === undefined) continue
    const list = contexts.get(s.agent) ?? []
    list.push(contextOf(step))
    contexts.set(s.agent, list)
  }
  return [...contexts.entries()]
    .map(([agent, list]) => ({ agent, median: median(list), samples: list.length }))
    .sort((a, b) => (a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0))
}

// Median: the middle value; for an even count the mean of the two middle ones.
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// Group rows by session id, keeping their array order.
function group<T extends { sessionId: string }>(rows: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const r of rows) {
    const list = groups.get(r.sessionId) ?? []
    list.push(r)
    groups.set(r.sessionId, list)
  }
  return groups
}

// Context of a step: input + cache read + cache write; the output counter of
// the previous step already sits in its context.
const contextOf = (st: StepRow): number => st.tokens.input + st.tokens.cacheRead + st.tokens.cacheWrite

// The price of every step, taken once: what its tokens cost at list price, or
// null when its model has none; and the price of a cache read of its cost,
// for the re-reads of the sources.
function priceSteps(steps: StepRow[], prices: PriceLookup): { usd: Map<StepRow, number | null>; read: Map<StepRow, number> } {
  const usd = new Map<StepRow, number | null>()
  const read = new Map<StepRow, number>()
  for (const st of steps) {
    const costs = prices(st.provider, st.model)
    const cost = costs ? costAt(costs, contextOf(st)) : undefined
    usd.set(st, cost ? priceOf(st.tokens, cost) : null)
    if (cost) read.set(st, cost.cacheRead / 1e6)
  }
  return { usd, read }
}

// The price of the steps of a session for one agent (issue #8): the model with
// the most steps among those; of a tie, the one with the most tokens, then the
// smaller provider and model — two providers of one name are two models. Its
// base rate, for the system prompt pays no tier by size. Without a price for
// that model, nothing.
function samplePriceOf(steps: StepRow[], agent: string, sample: string, prices: PriceLookup): SamplePrice | undefined {
  const acc = new Map<string, { provider: string; model: string; steps: number; tokens: number }>()
  for (const st of steps) {
    if (st.agent !== agent || st.sessionId !== sample) continue
    const key = `${st.provider}\u0000${st.model}`
    const a = acc.get(key) ?? { provider: st.provider, model: st.model, steps: 0, tokens: 0 }
    a.steps += 1
    a.tokens += sumTokens(st.tokens)
    acc.set(key, a)
  }
  let best: { provider: string; model: string; steps: number; tokens: number } | undefined
  let bestKey = ""
  for (const [key, a] of acc) {
    if (best === undefined || a.steps > best.steps || (a.steps === best.steps && (a.tokens > best.tokens || (a.tokens === best.tokens && key < bestKey)))) {
      best = a
      bestKey = key
    }
  }
  if (!best) return undefined
  const costs = prices(best.provider, best.model)
  const cost = costs ? baseCost(costs) : undefined
  if (!cost) return undefined
  return { model: best.model, input: cost.input, cacheRead: cost.cacheRead }
}

// The bound of the source attribution, as step-item pairs of a period:
// the scan of `sourcesOf` has two quadratic terms, the filter at about
// 5 ns per pair and the `later` loop at about 18 to 23 ns per iteration,
// and past it the scan holds the server of OpenCode for seconds. Measured
// on the machine of the owner (2026-12-09): 2.8 to 5.0 s at 200 000 000
// pairs, 0.6 to 1.2 s at 40 000 000. His 30 days hold 7 839 701 pairs,
// his largest session 1 753 980 — the bound is five times his month.
const SOURCE_PAIR_LIMIT = 40_000_000

// Step-item pairs: the steps and the items of each session, counted in one
// pass over each list, summed as the product over the sessions.
function sourcePairs(rows: Rows): number {
  const stepsOf = new Map<string, number>()
  for (const st of rows.steps) stepsOf.set(st.sessionId, (stepsOf.get(st.sessionId) ?? 0) + 1)
  let pairs = 0
  for (const it of rows.items) pairs += stepsOf.get(it.sessionId) ?? 0
  return pairs
}

// A tool is its name; the other kinds are the kind with the hyphen as a space.
const sourceKeyOf = (it: ItemRow): string => (it.kind === "tool" ? it.name : it.kind.replace("-", " "))

// Sources: what entered the context between two steps of a chain and what it
// costs in re-reads. The growth of a pair is context(n) - context(n-1) minus
// the output and the reasoning of the previous step; the items of the window
// `(t(n-1), t(n)]` share it by size, and each one carries its share forward
// once per step that follows in the same chain, priced at the cache read of
// the cost of the step that re-reads it. A compaction in the window
// ends the chain: the step after it starts a new one and carries no growth.
// With no item in the window, or sizes summing to zero, the growth is
// attributed to nothing. The cost is left out when no re-read of the source
// has a price, except that a source without re-reads carries cost 0.
function sourcesOf(rows: Rows, read?: Map<StepRow, number>): SourceRow[] {
  const stepsOf = group(rows.steps)
  const itemsOf = group(rows.items)
  const compsOf = group(rows.compactions)
  const acc = new Map<string, { count: number; growth: number; downstream: number; cost: number; reRead: boolean; pricedRead: boolean }>()
  for (const [sessionId, unsorted] of stepsOf) {
    const steps = [...unsorted].sort((a, b) => a.time - b.time)
    const readOf = read && steps.map((st) => read.get(st)) // the price of a cache read is looked up once per step, outside the quadratic loop below
    const comps = compsOf.get(sessionId) ?? []
    const startsChain = (n: number): boolean => comps.some((t) => t.time > steps[n - 1].time && t.time <= steps[n].time)
    for (let n = 1; n < steps.length; n++) {
      if (startsChain(n)) continue
      const growth = contextOf(steps[n]) - contextOf(steps[n - 1]) - steps[n - 1].tokens.output - steps[n - 1].tokens.reasoning
      if (!(growth > 0)) continue                                      // a NaN is not a growth
      // shortcut: this scan is quadratic in the size of one session and
      // bounded by sourcePairs — `compute` truncates the sources instead of
      // running it past SOURCE_PAIR_LIMIT pairs. The linear form, worth
      // writing when a real period comes near that bound: a cursor over the
      // items sorted once, and `later` in one backward pass.
      const window = (itemsOf.get(sessionId) ?? []).filter((it) => it.time > steps[n - 1].time && it.time <= steps[n].time)
      const totalSize = window.reduce((s, it) => s + it.size, 0)
      if (window.length === 0 || totalSize === 0) continue
      let later = 0
      let readSum = 0
      let priced = false
      for (let m = n + 1; m < steps.length && !startsChain(m); m++) {
        later += 1
        const rp = readOf?.[m]
        if (rp !== undefined) { readSum += rp; priced = true }
      }
      for (const it of window) {
        const share = (growth * it.size) / totalSize
        const key = sourceKeyOf(it)
        const a = acc.get(key) ?? { count: 0, growth: 0, downstream: 0, cost: 0, reRead: false, pricedRead: false }
        a.count += 1
        a.growth += share
        a.downstream += share * later
        if (read) {
          a.cost += share * readSum
          if (later > 0) a.reRead = true
          if (priced) a.pricedRead = true
        }
        acc.set(key, a)
      }
    }
  }
  return [...acc.entries()]
    .map(([key, a]): SourceRow => ({ key, count: a.count, growth: a.growth, downstream: a.downstream, ...(read && (a.pricedRead || !a.reRead) ? { cost: a.cost } : {}) }))
    .sort((a, b) => b.downstream - a.downstream || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

// The conversations of the advice: every conversation with steps (not only
// the five largest), its whole-tree tokens and the span from the earliest
// timeCreated to the latest timeUpdated of its sessions; null times are
// ignored and a conversation with none has a span of 0.
function conversationStatsOf(rows: Rows, roots: Map<string, string>, stepSessions: Set<string>): { tokens: number; spanMs: number }[] {
  const acc = new Map<string, { tokens: number; first: number; last: number }>()
  for (const s of rows.sessions) {
    if (!stepSessions.has(s.id)) continue
    const a = acc.get(roots.get(s.id)!) ?? { tokens: 0, first: Infinity, last: -Infinity }
    if (s.timeCreated !== null && s.timeCreated < a.first) a.first = s.timeCreated
    if (s.timeUpdated !== null && s.timeUpdated > a.last) a.last = s.timeUpdated
    acc.set(roots.get(s.id)!, a)
  }
  for (const st of rows.steps) {
    const root = roots.get(st.sessionId)
    const a = root !== undefined ? acc.get(root) : undefined
    if (a) a.tokens += sumTokens(st.tokens)
  }
  return [...acc.values()].map((a) => ({ tokens: a.tokens, spanMs: a.first === Infinity || a.last === -Infinity ? 0 : a.last - a.first }))
}

export function compute(rows: Rows, period: ReportPeriod, now: number, options: { sources: boolean; session?: ReportSession; prices?: PriceLookup; standingTarget?: number }): Report {
  // "all" has no lower bound of its own: the report spans from the earliest
  // time it holds, or starts at now when the rows are empty of times, and
  // the fixed cost takes every session with a creation time.
  let from = now
  if (period === "all") {
    for (const st of rows.steps) if (st.time < from) from = st.time
    for (const s of rows.sessions) if (s.timeCreated !== null && s.timeCreated < from) from = s.timeCreated
  } else {
    from = now - PERIOD_MS[period]
  }
  const roots = resolveRoots(rows.sessions)
  const stepSessions = new Set<string>()
  const grand = zeroTokens()
  for (const st of rows.steps) {
    stepSessions.add(st.sessionId)
    addTokens(grand, st.tokens)
  }
  const periodTokens = sumTokens(grand)
  // With a price list, every step is priced once and the cost of the totals,
  // the share tables and the conversations reads the same map.
  const priced = options.prices ? priceSteps(rows.steps, options.prices) : undefined
  let cost: ListCost | undefined
  if (priced) {
    let usd = 0
    let unpriced = 0
    for (const st of rows.steps) {
      const usdOf = priced.usd.get(st)
      if (usdOf == null) unpriced += sumTokens(st.tokens)
      else usd += usdOf
    }
    cost = { usd, unpriced }
  }
  let maxContext = 0
  let meanContext = 0
  let stepsOver300k = 0
  for (const st of rows.steps) {
    const ctx = contextOf(st)
    if (ctx > maxContext) maxContext = ctx
    meanContext += ctx
    if (ctx > 300_000) stepsOver300k += 1
  }
  if (rows.steps.length > 0) meanContext /= rows.steps.length
  const fixedCost = fixedCostOf(rows, period === "all" ? -Infinity : from, now)
  // Past the pair bound the attribution is not run: the report answers
  // `{ truncated: true }` — the same answer the service gives when it
  // truncates — and `stats.sources` reads null, so the rules that need
  // sources stay silent.
  const bounded = sourcePairs(rows) <= SOURCE_PAIR_LIMIT
  // The map of cache-read prices arrives only when a step has one: with none priced,
  // a source without re-reads would carry `cost: 0` and the page would draw a column for it.
  const sources = options.sources && bounded ? sourcesOf(rows, priced && priced.read.size > 0 ? priced.read : undefined) : []
  const stats: RecommendStats = {
    steps: rows.steps.length,
    totalTokens: periodTokens,
    maxContext,
    meanContext,
    stepsOver300k,
    sources: options.sources && bounded ? sources : options.sources ? null : [],
    fixedCost,
    conversations: conversationStatsOf(rows, roots, stepSessions),
  }
  const recommendations = recommend(stats)
  const byAgent = shareTable(rows.steps, (st) => st.agent, periodTokens, priced?.usd)
  // The price of each sample sits on the rows by agent only (issue #8): the terminal multiplies the band by it.
  if (options.prices) {
    for (const a of byAgent) {
      const price = samplePriceOf(rows.steps, a.key, a.sample, options.prices)
      if (price) a.samplePrice = price
    }
  }
  return {
    period,
    from,
    to: now,
    generatedAt: now,
    totals: totalsOf(rows, now, roots, stepSessions, grand, cost),
    byAgent,
    byModel: shareTable(rows.steps, (st) => st.model, periodTokens, priced?.usd),
    conversations: conversationsOf(rows, roots, stepSessions, periodTokens, priced?.usd),
    sources: options.sources && !bounded ? { truncated: true } : sources,
    fixedCost,
    standing: { target: options.standingTarget ?? STANDING_TARGET },
    recommendations,
    ...(options.session ? { session: options.session } : {}),
  }
}

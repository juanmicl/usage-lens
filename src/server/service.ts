// The service behind the RPC methods (spec 3, Architecture): it opens the
// database once on the first call, loads, computes, and keeps every answer
// inside a time budget. Every failure the user can act on is a ServiceError with one code
// of the contract; a database that cannot be opened or read answers
// db_schema_changed, like one that misses a column.
import { PERIOD_MS, type ErrorCode, type Report, type ReportPeriod, type Standing, type Summary } from "../shared/contract"
import { compute } from "../shared/compute"
import { checkSchema, resolveDbPath } from "./db"
import { openReadonly, type Db } from "./driver"
import { loadBase, loadItems } from "./load"

// The budget of one report: past half of it the second query
// (items) is skipped, past all of it the report gives up or drops the
// source-derived answers.
export const BUDGET_MS = 5_000

// A failure the RPC maps to one of the contract's error codes; the message
// is what the user reads.
export class ServiceError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

// The three answers behind the RPC methods: the full report of a period
// (scoped to one conversation with a `sessionId`), the 24-hour summary for
// the badge, and the standing cost of week 2.
export type Service = {
  report(period: ReportPeriod, sessionId?: string): Promise<Report>
  summary(): Promise<Summary>
  standing(): Promise<Standing>
}

// The seams of `createService`: `env` replaces process.env (tests pass a
// fixture path), `clock` serves the budget alone, `now` is the time of the
// report, `open` replaces the driver.
export type ServiceDeps = {
  env?: Record<string, string | undefined>
  clock?: () => number
  now?: () => number
  open?: (path: string) => Promise<Db>
}

// The recommendations that come from the second query; they are the ones
// dropped when the sources are not computed.
const SOURCE_RULES = new Set(["shell-output", "subagent-reports", "unused-skill"])

// Builds the service over the given seams. The database opens once, on the
// first call, and stays open for the life of the process: `resolveDbPath`
// finding nothing is db_not_found and a database that cannot be opened or
// read, or that misses a column, is db_schema_changed — always as
// ServiceError. `standing` always answers standing_unavailable; a report
// that cannot finish inside the budget answers too_slow when its items were
// skipped too, and marks the sources not computed otherwise.
export function createService(deps: ServiceDeps = {}): Service {
  const clock = deps.clock ?? (() => performance.now())
  // detached, performance.now throws on Node 20 and later
  const now = deps.now ?? Date.now
  const open = deps.open ?? openReadonly
  // The promise of the open: cached so parallel first calls open the
  // database once, and reset on a failure so a later call tries again.
  let opening: Promise<Db> | null = null

  // Opens the database. Nothing is cached on a failure, so every later call
  // fails the same way until the file is fixed. A file that cannot be
  // opened or read — locked, not a database — is db_schema_changed with the
  // error's message; a column the spec wants and does not find keeps its
  // own message.
  async function openDatabase(): Promise<Db> {
    const path = resolveDbPath(deps.env ?? process.env)
    if (!path) throw new ServiceError("db_not_found", "OpenCode database not found: set OPENCODE_DB")
    let handle: Db | null = null
    try {
      handle = await open(path)
      const missing = checkSchema(handle)
      if (missing) throw new ServiceError("db_schema_changed", `OpenCode changed its database: column ${missing} is missing`)
      return handle
    } catch (e) {
      handle?.close()
      if (e instanceof ServiceError) throw e
      throw new ServiceError("db_schema_changed", `The OpenCode database cannot be read: ${(e as Error).message}`)
    }
  }

  function database(): Promise<Db> {
    if (!opening) opening = openDatabase().catch((e) => { opening = null; throw e })
    return opening
  }

  // One path for report and summary: the base loads always; the items load
  // only when the caller wants sources and less than half the budget is
  // gone. Sources left out — skipped or past the budget — are marked
  // `{ truncated: true }` and the recommendations that need them are
  // dropped; skipped and past the budget both is nothing measured at all,
  // too_slow. The summary wants neither items nor sources, so the budget
  // cannot refuse it: it answers the totals it has.
  async function answer(period: ReportPeriod, sessionId: string | undefined, sources: boolean): Promise<Report> {
    const handle = await database()
    const start = clock()
    const to = now()
    // "all" scans every session there is without a scope: it answers 24h.
    const effective: ReportPeriod = period === "all" && !sessionId ? "24h" : period
    const from = effective === "all" ? null : to - PERIOD_MS[effective]
    const rows = loadBase(handle, from, to, sessionId)
    const skipped = sources && clock() - start >= BUDGET_MS / 2
    if (sources && !skipped) rows.items = loadItems(handle, from, to, rows.sessionIds)
    const result = compute(rows, effective, to, { sources, session: rows.session })
    if (sources) {
      const slow = clock() - start > BUDGET_MS
      if (skipped && slow) throw new ServiceError("too_slow", "The report took more than 5 seconds: try a shorter period")
      if (skipped || slow) {
        result.sources = { truncated: true }
        result.recommendations = result.recommendations.filter((r) => !SOURCE_RULES.has(r.rule))
      }
    }
    return result
  }

  return {
    report: (period, sessionId) => answer(period, sessionId, true),
    // The last 24 hours without the second query, reduced to what the badge
    // shows.
    summary: async () => {
      const r = await answer("24h", undefined, false)
      return { period: "24h", from: r.from, to: r.to, generatedAt: r.generatedAt, totals: r.totals }
    },
    // Not built until week 2: it always fails with its own code.
    standing: async () => {
      throw new ServiceError("standing_unavailable", "The standing cost arrives in week 2")
    },
  }
}

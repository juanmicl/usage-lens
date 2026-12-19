// Pure helpers for the /usage-lens terminal page: no drawing, no SDK.

import { PERIODS, PERIOD_MS, type ListCost, type ReportPeriod } from "../shared/contract"
import { fmtUsd, fmtUsdFine, hiddenName, pct } from "../shared/format"
import type { Standing } from "./standing"

/** Next period in dir, wrapping around: ("30d", 1) -> "24h". */
export function nextPeriod(p: ReportPeriod, dir: 1 | -1, periods: readonly ReportPeriod[] = PERIODS): ReportPeriod {
  const i = periods.indexOf(p)
  return i < 0 ? periods[0] : periods[(i + dir + periods.length) % periods.length]
}

// The layout of the page by the width of the terminal: two columns fit from
// one hundred characters. A bar has eight cells in general, fewer where a
// column of the page is tight so that the names keep room, none where there is
// none, and more on a wide terminal, where a column has room to spare: twelve
// from 150, sixteen from 180, twenty from 240, and no more past it. No figure
// is ever given up for one. The widths hold without a column of price
// (`extra` 0); with one, every edge moves `extra` cells later in one column
// and twice as much in two.
export type Layout = { readonly columns: 1 | 2; readonly cells: number }
const LAYOUTS: [from: number, layout: Layout][] = [
  [0, { columns: 1, cells: 0 }],
  [52, { columns: 1, cells: 4 }],
  [60, { columns: 1, cells: 8 }],
  [100, { columns: 2, cells: 4 }],
  [115, { columns: 2, cells: 6 }],
  [120, { columns: 2, cells: 8 }],
  [150, { columns: 2, cells: 12 }],
  [180, { columns: 2, cells: 16 }],
  [240, { columns: 2, cells: 20 }],
]

/** The layout of a terminal `width` columns wide, each of its columns carrying `extra` cells of figures more than `LAYOUTS` knows (the column of price and the gap before it): that of the last row of `LAYOUTS` which begins at a width it has, so that the names keep the room they keep without them. The same layout is always the same object, so that what depends on it is drawn again when it changes. */
export function layoutFor(width: number, extra = 0): Layout {
  let layout = LAYOUTS[0][1]
  for (const [from, next] of LAYOUTS) if (width >= from + extra * next.columns) layout = next
  return layout
}

export function visibleTitle(title: string, id: string, hidden: boolean): string {
  return hidden ? hiddenName("conv", id) : title
}

export function visibleProject(name: string, id: string, hidden: boolean): string {
  return hidden ? hiddenName("project", id) : name
}

/** A file path as shown: under `hidden` a stable code, else its last two segments ("/home/u/code/alpha/AGENTS.md" -> "alpha/AGENTS.md"), with the separator the path carries (a path of Windows shows whole on "/" alone). */
export function visibleFile(path: string, hidden: boolean): string {
  if (hidden) return hiddenName("file", path)
  const sep = path.includes("\\") ? "\\" : "/"
  const cut = path.lastIndexOf(sep)
  return cut < 0 ? path : path.slice(path.lastIndexOf(sep, cut - 1) + 1)
}

const ERROR_TEXT: Record<string, string> = {
  db_not_found: "The OpenCode database was not found. Set OPENCODE_DB if it lives elsewhere.",
  db_schema_changed: "OpenCode changed its database and usage-lens has not caught up.",
  too_slow: "The report took too long. Try a shorter period.",
  rpc_unavailable: "This terminal cannot reach the server plugin.",
}

export function errorText(code: string): string {
  return (Object.hasOwn(ERROR_TEXT, code) ? ERROR_TEXT[code] : undefined) ?? "Something went wrong."
}

/** The filled cells of a bar `width` cells wide for a `part` of the whole (0 to 1): whole cells, then the eighth that comes nearest, so that a small part is still seen. The cells left empty are the track. */
export function barText(part: number, width: number): string {
  if (!(width > 0) || !(part > 0)) return ""
  const eighths = Math.round(Math.min(1, part) * width * 8)
  const whole = Math.floor(eighths / 8)
  const eighth = eighths - whole * 8
  return "█".repeat(whole) + (eighth ? "▏▎▍▌▋▊▉"[eighth - 1] : "")
}

/** Whole cell widths summing to `width` for a stacked bar: every positive part gets at least one cell when `width` allows, never overflowing `width`. */
export function stackedWidths(parts: readonly number[], width: number): number[] {
  const out = parts.map(() => 0)
  const w = Math.floor(width)
  if (parts.length === 0 || !(w > 0) || !Number.isFinite(w)) return out
  const clean = parts.map((p) => (Number.isFinite(p) && p > 0 ? p : 0))
  const active = clean.flatMap((p, i) => (p > 0 ? [i] : []))
  if (active.length === 0) return out
  if (w <= active.length) {
    // Narrower than the active segments: give one cell each to the largest `w` parts.
    active.sort((a, b) => clean[b] - clean[a] || a - b)
    for (let i = 0; i < w; i++) out[active[i]] = 1
    return out
  }
  const total = active.reduce((sum, i) => sum + clean[i], 0)
  const exact = clean.map((p) => (p / total) * w)
  let sum = 0
  for (const i of active) {
    out[i] = Math.max(1, Math.floor(exact[i]))
    sum += out[i]
  }
  if (sum < w) {
    const order = [...active].sort((a, b) => (exact[b] - out[b]) - (exact[a] - out[a]) || a - b)
    for (let k = 0; k < w - sum; k++) out[order[k]]++
  }
  while (sum > w) {
    // Take one cell back from the segment most above its exact share, keeping every active segment at >= 1.
    let pick = -1
    for (const i of active) {
      if (out[i] <= 1) continue
      if (pick < 0 || out[i] - exact[i] > out[pick] - exact[pick]) pick = i
    }
    if (pick < 0) break
    out[pick]--
    sum--
  }
  return out
}

/** The place of a name in a palette of `size` colors: from the name alone (sdbm over its code units), so that the same name keeps its color in every table, on every period and in every session. A palette with no color places every name at 0. */
export function colorIndex(name: string, size: number): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (Math.imul(hash, 65599) + name.charCodeAt(i)) >>> 0
  return size > 0 ? hash % size : 0
}

/** The place of each of `names` in a palette of `size` hues: each starts where its name hashes to and moves to the next free hue, so that no two share one while the palette has a hue for each. The places depend on the list and its order alone: give it the closed list, then take those of the names shown. `-1` for a name left without a hue of its own, or with no hue at all: the one that draws it tells it apart another way. */
export function huePlaces(names: readonly string[], size: number): number[] {
  const taken = new Set<number>()
  return names.map((name) => {
    let place = colorIndex(name, size)
    while (taken.has(place) && taken.size < size) place = (place + 1) % size
    const own = size > 0 && !taken.has(place)
    taken.add(place)
    return own ? place : -1
  })
}

type RGB = { readonly r: number; readonly g: number; readonly b: number }
// The shades of a hue, the nearest to the vivid 400 first: what the host gives its agent names.
const STEPS = [400, 300, 500, 200, 600, 100, 700, 800, 900]
// A name is text: below this a color is hard to read on the background.
const READABLE = 3
// One channel of a color as light is measured, and the three together: the
// relative luminance, on which a contrast is computed.
const light = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const luminance = ({ r, g, b }: RGB) => 0.2126 * light(r) + 0.7152 * light(g) + 0.0722 * light(b)
const contrast = (a: RGB, b: RGB) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }

/** Among the shades of a hue of the categorical palette, the one nearest the vivid 400 that keeps 3:1 on `back`: the palette of a theme does not read the same in the light and in the dark, and in some themes no shade of 400 does. `fallback` when none does, or the hue has none. */
export function shadeOf<C extends RGB>(scale: Readonly<Record<number, C>>, back: RGB, fallback: C): C {
  const step = STEPS.find((s) => scale[s] !== undefined && contrast(scale[s], back) >= READABLE)
  return step === undefined ? fallback : scale[step]
}

/** `text` in `room` cells: whole when it fits, else its beginning and one ellipsis at the end. The `truncate` of the renderer cuts in the middle. */
export function cutEnd(text: string, room: number): string {
  const chars = [...text]
  return chars.length <= room ? text : room < 1 ? "" : chars.slice(0, room - 1).join("") + "…"
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" })
const DAY_AND_TIME = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

/** The line of the cost in the header: empty without a cost; the cost at list price, then the tokens without a price when there are some; the sentence of no price when no model of the period has one. */
export function costNote(cost: ListCost | undefined, tokens: number): string {
  if (cost === undefined) return ""
  if ("unavailable" in cost) return "Cost at list price: the catalog of models did not answer."
  // A figure of zero would read as a price known to be zero, and a share that rounds
  // to 0.0 % would read as no missing price at all.
  if (tokens > 0 && cost.unpriced >= tokens) return "Cost at list price: no model of this period has a price."
  const share = tokens > 0 ? cost.unpriced / tokens : 0
  const unpriced = share > 0 ? ` · no price for ${share < 0.0005 ? "under 0.1 %" : pct(share)} of the tokens` : ""
  return `${fmtUsd(cost.usd)} at list price${unpriced}`
}

/** The line of the cost in the header as parts: a figure leads it in the base color and the rest is muted; a sentence (no model has a price, the catalog did not answer) stays muted whole. */
export function costParts(note: string): [text: string, tone: "base" | "muted"][] {
  const cut = note.indexOf(" ")
  return cut > 0 && /^[$<]/.test(note) ? [[note.slice(0, cut), "base"], [note.slice(cut), "muted"]] : [[note, "muted"]]
}

/** Whether the report priced something: the prices on and the catalog answered. The band draws its note of price only then, for with the prices off it is the band of today. */
export function reportPriced(cost: ListCost | undefined): boolean {
  return cost !== undefined && "usd" in cost
}

/** The cells of the column of price of a table, one by row: none when no row carries a cost (the page of today: no column, no empty cell); else the dollars of each row at list price, an empty cell for a row without one. A cost of 0 is a price. */
export function priceCells(rows: readonly { cost?: number }[]): string[] | undefined {
  if (!rows.some((row) => row.cost !== undefined)) return undefined
  return rows.map((row) => (row.cost === undefined ? "" : fmtUsd(row.cost)))
}

// It says "price": the owner wants the heading short and plain, and the mark "at list price" stays in the line of the header. The column is as wide as the widest of its heading and its cells.
export const PRICE_HEAD = "price"

/** The cells the column of price of a table takes in the column of the page: none when the table carries no column, else the gap before it and its width. */
export function priceRoom(rows: readonly { cost?: number }[], gap: number): number {
  const cells = priceCells(rows)
  return cells ? gap + Math.max(PRICE_HEAD.length, ...cells.map((cell) => cell.length)) : 0
}

// The dollars of the band. Types only come from `./standing`, which imports this file: a value would make a cycle.

/** What carries a price per request: the band, a row or an item of it. */
type Priced = { cached?: number; uncached?: number }

/** The dollars of one request as two cells, of the band, a row or an item; none when the band has no price: its model has none, or the prices are off. */
export function standingPrice(n: Priced): [string, string] | undefined {
  return n.cached === undefined || n.uncached === undefined ? undefined : [fmtUsdFine(n.cached), fmtUsdFine(n.uncached)]
}

/** What a row or an item of the band says of its dollars for one request: with the columns, two cells at the end of its line, empty without a price; without them, a line under it, and none without a price. Not for one request (`perRequest` false): empty cells, or nothing. The prompts of the agents are of that kind: they differ per agent, like their tokens, of which none is shown for one request, so a figure on the base of the band would mislead. */
export function standingDollars(n: Priced, columns: boolean, perRequest = true): { cells?: [string, string]; under?: string } {
  const price = perRequest ? standingPrice(n) : undefined
  if (columns) return { cells: price ?? ["", ""] }
  return price ? { under: `${price[0]} at the cached price · ${price[1]} at the uncached price` } : {}
}

// The two columns of dollars stand in a row only where the name keeps, beside them, the room it keeps at 80 columns without them. Under that, a row and an item that has dollars says them on a line under itself.
export const STANDING_NAME_ROOM = 40

/** Whether the two columns of dollars stand in the rows of a band `width` cells wide: something carries dollars, and the name keeps its room beside the columns of figures, `cells` wide each and each followed by a gap of `gap`. */
export function standingColumns(s: Standing, width: number, cells: readonly number[], gap: number): boolean {
  const priced = s.rows.some((row) => row.cached !== undefined || row.names.some((n) => n.cached !== undefined))
  return priced && width - cells.reduce((t, n) => t + gap + n, 0) >= STANDING_NAME_ROOM
}

/** A sentence in its clauses: it breaks after a comma or a semicolon. */
export function clauses(text: string): string[] {
  return [...text.matchAll(/.+?[;,] |.+$/g)].map((m) => m[0].trimEnd())
}

/** The dates a report covers, in the local time; "all time" when an "all" report holds no span. */
export function formatRange(period: ReportPeriod, from: number, to: number): string {
  if (period === "all" && from >= to) return "all time"
  const end = Math.max(from, to - 1)
  const fmt = period === "24h" || (period === "all" && to - from <= PERIOD_MS["24h"]) ? DAY_AND_TIME : DAY
  return fmt.formatRange(new Date(from), new Date(end))
}

/** One group of the keys of the footer: the keys, and what they do. */
export type HelpGroup = { keys: string; does: string }

/** The groups of the footer, in order: with `s` to toggle scope only when a session is open, on one line of 80 columns. */
export function helpGroups(hasSession: boolean, inSession: boolean): HelpGroup[] {
  return [
    { keys: "← →", does: "period" },
    ...(hasSession ? [{ keys: "s", does: inSession ? "all" : "session" }] : []),
    // Page up, page down, home and end scroll too: the owner wants the footer short, so they are not named.
    { keys: "↑ ↓", does: "scroll" },
    { keys: "h", does: "names" },
    { keys: "r", does: "refresh" },
    { keys: "esc", does: "back" },
  ]
}

// The /usage-lens page.
//
// Three states, one of which holds the report. That block is keyed on the
// report: a new one draws it again. A hidden name, a recalculation under way
// and a change of theme are written in place; a change of width redraws the
// columns when their number or the cells of a bar changes, and nothing else.
import type { BoxRenderable, RGBA, ScrollBoxRenderable } from "@opentui/core"
import type { Plugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "@opentui/solid"
import { Index, Match, Show, Switch, batch, createMemo, createSignal, onCleanup, onMount, type JSX } from "solid-js"
import { PERIODS, SESSION_PERIODS, type ListCost, type Recommendation, type Report, type ReportPeriod, type ReportSession, type Share, type Tokens } from "../shared/contract"
import { fmt, fmtUsdFine, pct } from "../shared/format"
import { createLens, errorCode } from "./client"
import { standingCut, standingLabel, standingMeasured, standingNote, standingOf, standingPriceNote, standingSamples, standingSkillsNote, STANDING_ROW_NAMES, type Standing, type StandingName, type StandingRow } from "./standing"
import { barText, colorIndex, costNote, costParts, cutEnd, errorText, formatRange, helpGroups, huePlaces, layoutFor, nextPeriod, priceCells, PRICE_HEAD, priceRoom, shadeOf, stackedWidths, visibleProject, visibleTitle, type HelpGroup, type Layout } from "./view"

type TuiContext = Plugin.Context
type Theme = TuiContext["theme"]

const SHORT: Record<ReportPeriod, string> = { "24h": "24 h", "7d": "7 d", "30d": "30 d", all: "all" }
const PENDING: Record<ReportPeriod, string> = {
  "24h": "Reading the last 24 hours…",
  "7d": "Reading the last 7 days…",
  "30d": "Reading the last 30 days…",
  all: "Reading this session…",
}
const TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" })

// The colors the page draws with, all taken from the theme of the terminal.
// The accent is the color the theme gives a link: the one color besides the
// base and the muted that reads well on the background in a light theme too.
type Palette = { base: RGBA; muted: RGBA; accent: RGBA; error: RGBA; border: RGBA; back: RGBA; categorical: Theme["categorical"] }
const paletteOf = (t: Theme): Palette => ({
  base: t.text.base,
  muted: t.text.muted,
  accent: t.markdown.link,
  error: t.text.feedback.error.base,
  border: t.border.base,
  back: t.background.base,
  categorical: t.categorical,
})

// The color of a row: the hue of the categorical palette of the theme that its
// name picks, in the shade that reads on the background. The same name, the
// same color: in every table outside the band of the standing cost, on every
// period, in every session.
const colorOf = (p: Palette, name: string) => {
  const hue = p.categorical[colorIndex(name, p.categorical.length)]
  return hue === undefined ? p.base : shadeOf(hue, p.back, p.base)
}

// The color of a row of the band of the standing cost, in its segment and in
// its name: the hue it holds among the six rows (a hash of the name alone made
// two of them one color, next to each other in the bar). The places come from
// the closed list of the rows, never from the rows on screen, so a row keeps
// its color whatever is shown. A row left without a hue of its own, in a
// palette with fewer hues than rows, takes the base color: it is still not the
// color of the row it would share one with.
const standingColorOf = (p: Palette, name: string): RGBA => {
  const place = huePlaces(STANDING_ROW_NAMES, p.categorical.length)[STANDING_ROW_NAMES.indexOf(name)]
  const hue = place === undefined || place < 0 ? undefined : p.categorical[place]
  return hue === undefined ? p.base : shadeOf(hue, p.back, p.base)
}

type Tone = "base" | "muted" | "bold" | "accent" | "error"
type Part = readonly [text: string, tone?: Tone]
const styleOf = (p: Palette, tone: Tone = "base") =>
  tone === "bold" ? { fg: p.base, bold: true } : { fg: tone === "muted" ? p.muted : tone === "accent" ? p.accent : tone === "error" ? p.error : p.base }

const total = (t: Tokens) => t.input + t.output + t.reasoning + t.cacheRead + t.cacheWrite

// The line between the two columns: one upright, no corners.
const BAR = { topLeft: "", topRight: "", bottomLeft: "", bottomRight: "", horizontal: "", vertical: "│", topT: "", bottomT: "", leftT: "", rightT: "", cross: "" }

/** One line built from runs: a figure in the base color, a label in the muted one. A run whose text or color changes is written again, not rebuilt. */
function Line(props: { p: () => Palette; parts: Part[]; wrap?: boolean }) {
  return (
    <text {...(props.wrap ? {} : { wrapMode: "none" })}>
      <Index each={props.parts}>{(part) => <span style={styleOf(props.p(), part()[1])}>{part()[0]}</span>}</Index>
    </text>
  )
}

/** A sentence in its clauses, muted: it breaks after a comma or a semicolon. */
const clauses = (text: string): Part[][] => [...text.matchAll(/.+?[;,] |.+$/g)].map((m): Part[] => [[m[0].trimEnd(), "muted"]])

/** Runs of text side by side, each whole on a line of the terminal; where one does not fit beside the others, it starts the line under, at the same indent. Only a run wider than the line itself wraps, by words: a dollar is never parted from its words, and nothing is cut. */
function Segments(props: { p: () => Palette; segments: Part[][]; indent?: number }) {
  return (
    <box flexDirection="row" flexWrap="wrap" columnGap={1} {...(props.indent ? { paddingLeft: props.indent } : {})}>
      <Index each={props.segments}>{(segment) => <box flexShrink={1}><Line p={props.p} wrap parts={segment()} /></box>}</Index>
    </box>
  )
}

/** The title of the page, and the period switcher at the other end of the line: the segments for the active scope, the one in use drawn inside out. */
function TitleRow(props: { p: () => Palette; period: ReportPeriod; inSession: boolean; session?: ReportSession; hidden?: boolean }) {
  const off = () => ({ fg: props.p().muted })
  const periods = () => (props.inSession ? SESSION_PERIODS : PERIODS)
  const heading = (): Part[] => {
    if (props.session) {
      const title = visibleTitle(props.session.title.trim(), props.session.id, props.hidden ?? false) || "Untitled"
      return [["usage-lens", "bold"], [" · ", "muted"], [title]]
    }
    return [["usage-lens", "bold"], [" · ", "muted"], [props.inSession ? "This session" : "All sessions"]]
  }
  return (
    <box flexDirection="row" justifyContent="space-between" columnGap={2}>
      <Fit p={props.p} parts={heading()} />
      <text flexShrink={0} wrapMode="none">
        <span style={off()}>{"‹ "}</span>
        {periods().map((period) => (
          <span style={period === props.period ? { fg: props.p().back, bg: props.p().base, bold: true } : off()}>{` ${SHORT[period]} `}</span>
        ))}
        <span style={off()}>{" ›"}</span>
      </text>
    </box>
  )
}

/** A titled block: the title in bold, a rule to the end of the column, then the content. */
function Section(props: { p: () => Palette; title: string; children: JSX.Element }) {
  return (
    <box flexDirection="column">
      <box flexDirection="row" alignItems="center" columnGap={1}>
        <text>
          <span style={{ fg: props.p().base, bold: true }}>{props.title}</span>
        </text>
        <box border={["top"]} borderColor={props.p().border} flexGrow={1} />
      </box>
      {props.children}
    </box>
  )
}

// One row of a table: a name, its figures, optional share bar (0 to 1), optional color key when display text differs, and optional nested breakdown rows.
// `under`: muted lines under the row or the item, each one step in from it.
type ChildRow = { name: string; figures: string[]; under?: string[] }
type Row = { name: string; figures: string[]; part?: number; colorKey?: string; children?: ChildRow[]; under?: string[] }

// The width of each column of figures of a table: its heading, or its widest cell across rows and nested children. The name takes what they leave.
const widths = (head: string[], rows: Row[]) =>
  head.slice(1).map((h, i) => Math.max(h.length, ...rows.flatMap((row) => [row.figures[i].length, ...(row.children ?? []).map((c) => (c.figures[i] ?? "").length)])))

// Cut styled runs to `room` cells total, preserving each run's tone up to the cut.
const cutParts = (parts: Part[], room: number): Part[] => {
  const cut = [...cutEnd(parts.map((x) => x[0]).join(""), room)]
  const out: Part[] = []
  let i = 0
  for (const [text, tone] of parts) {
    if (i >= cut.length) break
    const len = [...text].length
    out.push([cut.slice(i, i + len).join(""), tone])
    i += len
  }
  return out
}

/**
 * A name or styled line in the room its row leaves it: whole when it fits, else cut at the end with one ellipsis.
 * The page cuts it itself (the `truncate` of the renderer cuts in the middle): the box is the room, its width comes from the layout, one frame late.
 * shortcut: a character two cells wide counts as one, so a name of those is cut short without the mark; count cells when a name needs it.
 */
function Fit(props: { text: string; fg: () => RGBA; p?: never; parts?: never } | { p: () => Palette; parts: Part[]; text?: never; fg?: never }) {
  const [room, setRoom] = createSignal(Infinity)
  const hasParts = "parts" in props
  return (
    <box flexDirection="row" flexGrow={1} minWidth={0} overflow="hidden" onSizeChange={function (this: BoxRenderable) { setRoom(this.width) }}>
      {hasParts ? (
        <Line p={props.p!} parts={cutParts(props.parts!, room())} />
      ) : (
        <text wrapMode="none" fg={props.fg!()}>{cutEnd(props.text!, room())}</text>
      )}
    </box>
  )
}

/** The bar of a row: the part of the whole in the color of the name, the rest a track of dots. */
function Bar(props: { p: () => Palette; part: number; color: () => RGBA; cells: number }) {
  const fill = () => barText(props.part, props.cells)
  return (
    <text flexShrink={0} wrapMode="none">
      <span style={{ fg: props.color() }}>{fill()}</span>
      <span style={{ fg: props.p().muted }}>{"·".repeat(props.cells - fill().length)}</span>
    </text>
  )
}

/** A table of one column of the page: the name takes the width the other cells leave, in the color of its name; the figures sit right-aligned under `head`, in the base color. With `bar` and `cells`, a bar of `cells` cells stands before the figure at that place, filled by the part of the row. With `color`, how a name picks its color; `colorOf` otherwise. */
function Table(props: { p: () => Palette; head: string[]; rows: Row[]; empty: string; w?: number[]; gap?: number; bar?: number; cells?: number; rowGap?: number; color?: typeof colorOf }) {
  if (props.rows.length === 0) return <Line p={props.p} parts={[[props.empty, "muted"]]} />
  const w = props.w ?? widths(props.head, props.rows)
  const cells = props.cells ?? 0
  const line = (name: string, figures: string[], part: number | undefined, tone: "muted" | "base", colorKey = name, indent = 0) => {
    const color = () => (props.color ?? colorOf)(props.p(), colorKey)
    // The bar before the figure at `bar`, or at the end of the row when `bar` is past the last one. The heading and child rows leave the place blank.
    const slot = () => (tone === "base" ? <Bar p={props.p} part={part ?? 0} color={color} cells={cells} /> : <text flexShrink={0} fg={props.p().muted}>{" ".repeat(cells)}</text>)
    const wanted = (i: number) => props.bar === i && cells > 0
    return (
      <box flexDirection="row" {...(indent ? { paddingLeft: indent } : {})} columnGap={props.gap ?? 2}>
        <Fit text={name} fg={() => (tone === "base" ? color() : styleOf(props.p(), tone).fg)} />
        {figures.map((cell, i) => (
          <>
            {wanted(i) ? slot() : null}
            <text flexShrink={0} fg={styleOf(props.p(), tone).fg}>{cell.padStart(w[i])}</text>
          </>
        ))}
        {props.bar !== undefined && wanted(figures.length) ? slot() : null}
      </box>
    )
  }
  const under = (lines: string[] | undefined, indent: number) => lines?.map((text) => <Segments p={props.p} segments={clauses(text)} indent={indent} />)
  const entry = (r: Row) => {
    const head = line(r.name, r.figures, r.part, "base", r.colorKey ?? r.name)
    const item = (c: ChildRow, i: number) => {
      const one = line(`${i === r.children!.length - 1 ? "└ " : "├ "}${c.name}`, c.figures, undefined, "muted", undefined, 2)
      return c.under ? <box flexDirection="column">{one}{under(c.under, 4)}</box> : one
    }
    const body = [...(under(r.under, 2) ?? []), ...(r.children ?? []).map(item)]
    return body.length === 0 ? head : <box flexDirection="column">{head}{body}</box>
  }
  const body = props.rows.map(entry)
  return (
    <box flexDirection="column">
      {line(props.head[0], props.head.slice(1), undefined, "muted")}
      {props.rowGap ? <box flexDirection="column" rowGap={props.rowGap}>{body}</box> : body}
    </box>
  )
}

const SHARE_HEAD = ["name", "sessions", "steps", "tokens", "share"]
/** The figures of a row, then the cell of its price when the table carries the column (`priceCells`): empty for a row without a cost. */
const withPrice = (figures: string[], prices: string[] | undefined, i: number): string[] => (prices ? [...figures, prices[i]] : figures)
const shareRow = (r: Share, prices: string[] | undefined, i: number): Row => ({ name: r.key, figures: withPrice([fmt(r.sessions), fmt(r.steps), fmt(total(r.tokens)), pct(r.share)], prices, i), part: r.share })

/** One of the two "who spends it" tables: a bar of the share between the tokens and the percentage; the price of a row in a last column when a row of the table carries one. */
function Shares(props: { p: () => Palette; title: string; rows: Share[]; w?: number[]; gap?: number; cells: number }) {
  const prices = priceCells(props.rows)
  return (
    <Section p={props.p} title={props.title}>
      <Table p={props.p} head={prices ? [...SHARE_HEAD, PRICE_HEAD] : SHARE_HEAD} rows={props.rows.map((r, i) => shareRow(r, prices, i))} w={props.w} gap={props.gap} bar={3} cells={props.cells} empty="No steps in this period." />
    </Section>
  )
}

function Conversations(props: { p: () => Palette; r: Report; hidden: boolean }) {
  const list = props.r.conversations
  if (list.length === 0) {
    return (
      <Section p={props.p} title="Largest conversations">
        <Line p={props.p} parts={[["No conversations in this period.", "muted"]]} />
      </Section>
    )
  }
  const tokens = list.map((c) => fmt(total(c.tokens)))
  const shares = list.map((c) => pct(c.share))
  const prices = priceCells(list)
  const wTokens = Math.max("tokens".length, ...tokens.map((s) => s.length))
  const wShare = Math.max("share".length, ...shares.map((s) => s.length))
  const wPrice = Math.max(PRICE_HEAD.length, ...(prices ?? []).map((s) => s.length))
  // The second line of a conversation: its folder, its sessions and its agents.
  const meta = (c: Report["conversations"][number]) => {
    // The loader names "?" what has no name: a conversation without a folder shows none, hidden or not.
    const folder = c.project === "" || c.project === "?" ? "" : visibleProject(c.project, c.projectId, props.hidden)
    return [folder, `${c.sessions} session${c.sessions === 1 ? "" : "s"}`, c.agents.join(", ")].filter(Boolean).join(" · ")
  }
  return (
    <Section p={props.p} title="Largest conversations">
      <box flexDirection="column">
        <box flexDirection="row" columnGap={2}>
          <text flexGrow={1} minWidth={0} fg={props.p().muted}>title</text>
          <text flexShrink={0} fg={props.p().muted}>{"tokens".padStart(wTokens)}</text>
          <text flexShrink={0} fg={props.p().muted}>{"share".padStart(wShare)}</text>
          {prices ? <text flexShrink={0} fg={props.p().muted}>{PRICE_HEAD.padStart(wPrice)}</text> : null}
        </box>
        {list.map((c, i) => (
          <box flexDirection="column">
            <box flexDirection="row" columnGap={2}>
              <Fit text={visibleTitle(c.title.trim(), c.id, props.hidden) || "Untitled"} fg={() => props.p().base} />
              <text flexShrink={0} fg={props.p().base}>{tokens[i].padStart(wTokens)}</text>
              <text flexShrink={0} fg={props.p().base}>{shares[i].padStart(wShare)}</text>
              {prices ? <text flexShrink={0} fg={props.p().base}>{prices[i].padStart(wPrice)}</text> : null}
            </box>
            <box flexDirection="row" paddingLeft={2}>
              <Fit text={meta(c)} fg={() => props.p().muted} />
            </box>
          </box>
        ))}
      </box>
    </Section>
  )
}

/** The sources: a bar of the part of each in the whole re-read cost, at the end of the row (the table has no column for it, and the bar adds none). The price of the re-read stands beside its tokens when a source carries one. */
function Sources(props: { p: () => Palette; r: Report; cells: number }) {
  const s = props.r.sources
  const whole = "truncated" in s ? 0 : s.reduce((t, x) => t + x.downstream, 0)
  const prices = "truncated" in s ? undefined : priceCells(s)
  const rows: Row[] = "truncated" in s ? [] : s.map((x, i) => ({ name: x.key, figures: withPrice([`${fmt(x.growth)} ≈`, `${fmt(x.downstream)} ≈`], prices, i), part: whole > 0 ? x.downstream / whole : 0 }))
  return (
    <Section p={props.p} title="What entered the context">
      {"truncated" in s ? (
        <Line p={props.p} parts={[["not computed for this period", "muted"]]} />
      ) : (
        <>
          <Table
            p={props.p}
            head={["source", "entered", "re-read cost", ...(prices ? [PRICE_HEAD] : [])]}
            rows={rows}
            // The bar stays at the end of the row, after the column of price when there is one.
            bar={prices ? 3 : 2}
            cells={props.cells}
            empty="Nothing entered the context in this period."
          />
          {s.length > 0 ? <Line p={props.p} wrap parts={[["Estimated from the size of what was inserted between two steps.", "muted"]]} /> : null}
        </>
      )}
    </Section>
  )
}

const STANDING_HEAD = ["part", "per request", "in the period", "share"]
const STANDING_DOLLARS = ["cached", "uncached"]
// The two columns of dollars stand in a row only where the name keeps, beside them, the room it keeps at 80 columns without them. Under that, a row and an item that has dollars says them on a muted line under itself.
const STANDING_NAME_ROOM = 40
// What draws the table of the band again: the names hidden or shown, and the columns of dollars standing or not. The key is never 0: a `Show` draws nothing for a falsy key.
const STANDING_TABLE = 1
const STANDING_HIDDEN = 2
const STANDING_COLUMNS = 4

/** The dollars of one request as two cells, of the band, a row or an item; none when a sample that carries it has no price. */
const standingPrice = (n: { cached?: number; uncached?: number }): [string, string] | undefined => (n.cached === undefined || n.uncached === undefined ? undefined : [fmtUsdFine(n.cached), fmtUsdFine(n.uncached)])
const standingPriceLine = ([cached, uncached]: [string, string]) => `${cached} at the cached price · ${uncached} at the uncached price`

/** What a row or an item of the band says of its dollars for one request: with the columns, two cells at the end of its line, empty without a price; without them, a muted line under it, and none without a price. Not for one request (`perRequest` false): empty cells, or nothing, as for the prompts of the agents, which differ per agent like their tokens, of which the page shows none per request. */
const standingDollars = (n: { cached?: number; uncached?: number }, columns: boolean, perRequest = true): { cells?: [string, string]; under?: string } => {
  const price = perRequest ? standingPrice(n) : undefined
  if (columns) return { cells: price ?? ["", ""] }
  return price ? { under: standingPriceLine(price) } : {}
}

/** The line of the band in segments: the tokens of today, then what a request costs at both prices, which only a band where every sample has a price carries. A segment never parts from its words where the line wraps. */
const standingHero = (s: Standing): Part[][] => {
  const mark = s.estimated ? " ≈" : ""
  const tokens: Part[] = [
    [`${fmt(s.perRequest)}${mark}`, "bold"],
    [" tokens in every request · ", "muted"],
    [`${fmt(s.inPeriod)}${mark}`, "bold"],
    [" in the period", "muted"],
  ]
  const price = standingPrice(s)
  return price ? [tokens, [["· ", "muted"], [price[0]], [" at the cached price · ", "muted"], [price[1]], [" at the uncached price", "muted"]]] : [tokens]
}

/** Full-width stacked horizontal proportion bar: solid segments colored by each row's name, summing to the measured bar width. */
function StackedBar(props: { p: () => Palette; rows: Standing["rows"]; width: number }) {
  const [room, setRoom] = createSignal<number | null>(null)
  // `props.width` fills frame 0 cleanly; `onSizeChange` refines to the actual laid-out width (e.g. if a scrollbar reserves a cell).
  const cells = createMemo(() => stackedWidths(props.rows.map((r) => r.part), room() ?? props.width))
  return (
    <box flexDirection="row" width="100%" minWidth={0} overflow="hidden" onSizeChange={function (this: BoxRenderable) { setRoom(this.width) }}>
      <text wrapMode="none">
        <Index each={props.rows}>
          {(row, i) => <span style={{ fg: standingColorOf(props.p(), row().name) }}>{"█".repeat(cells()[i] ?? 0)}</span>}
        </Index>
      </text>
    </box>
  )
}

/** The items under a row. With `columns`, the dollars of an item stand in two cells at the end of its line; without, on a muted line under it, then `cut` under the first. */
const standingChildren = (s: Standing, row: StandingRow, hidden: boolean, mark: string, columns: boolean, cut?: string): ChildRow[] => {
  const priced = (name: string, figures: string[], n: { cached?: number; uncached?: number }): ChildRow => {
    const dollars = standingDollars(n, columns, row.key !== "agent")
    return { name, figures: [...figures, ...(dollars.cells ?? [])], ...(dollars.under ? { under: [dollars.under] } : {}) }
  }
  const label = (n: StandingName) => standingLabel(row.key, n.label, hidden)
  let items: ChildRow[]
  if (row.key === "skills") {
    // The split shares out the row by the size of each catalog entry, not by a
    // measure of its own: every figure is an estimate, marked so whatever the
    // answer of OpenCode said.
    items = row.names.map((n) => priced(label(n), [`${fmt(s.coveredSteps > 0 ? n.tokens / s.coveredSteps : 0)} ≈`, `${fmt(n.tokens)} ≈`, `${pct(s.inPeriod > 0 ? n.tokens / s.inPeriod : 0)} ≈`], n))
  } else if (row.key === "tools") {
    items = row.names.map((n) => priced(label(n), [`${fmt(n.tokens)}${mark}`, "", ""], n))
  } else {
    items = row.names.map((n) =>
      priced(
        label(n),
        [
          // Agent prompts differ per agent, so a blended per-request average across all steps would mislead.
          row.key === "agent" ? "" : `${fmt(s.coveredSteps > 0 ? n.tokens / s.coveredSteps : 0)}${mark}`,
          `${fmt(n.tokens)}${mark}`,
          pct(s.inPeriod > 0 ? n.tokens / s.inPeriod : 0),
        ],
        n,
      ),
    )
  }
  if (cut) items[0] = { ...items[0], under: [...(items[0].under ?? []), cut] }
  // `count` is the whole for tools and skills; a row of labels says with `more` what it leaves out.
  const extra = row.count !== undefined ? row.count - row.names.length : row.more ?? 0
  if (extra > 0) items.push(priced(`+${extra} more`, ["", "", ""], {}))
  return items
}

/** What every request carries, measured by OpenCode on one session per agent: `null` while it is measured. `cost` tells whether the report priced anything. */
function StandingSection(props: { p: () => Palette; s: Standing | null; hidden: boolean; width: number; target: number; cost: ListCost | undefined }) {
  /** The table of the band; `columns` says where the dollars of a row stand. */
  const table = (s: Standing | null, hidden: boolean, columns: boolean): Row[] => {
    if (!s) return []
    const mark = s.estimated ? " ≈" : ""
    return s.rows.map((row) => {
      const dollars = standingDollars(row, columns)
      return {
        name: row.count !== undefined ? `${row.name} (${row.count})` : row.name,
        // The color is looked up by `row.name` ("Tools"), not "Tools (13)": the same key as its segment in the StackedBar.
        colorKey: row.name,
        figures: [`${fmt(row.perRequest)}${mark}`, `${fmt(row.inPeriod)}${mark}`, pct(row.part), ...(dollars.cells ?? [])],
        part: row.part,
        ...(dollars.under ? { under: [dollars.under] } : {}),
        children: standingChildren(s, row, hidden, mark, columns, row.key === "instructions" ? standingCut(s, props.target) : undefined),
      }
    })
  }
  // The page hands its width down when the layout changes, and then only: the band reads its own where it is laid out, one frame late, as the bar above the table does.
  const [room, setRoom] = createSignal<number | undefined>(undefined)
  /** Whether the two columns of dollars stand in the rows: something carries dollars, and the name keeps its room beside the columns. */
  const withColumns = (s: Standing | null): boolean => {
    if (!s) return false
    const w = widths([...STANDING_HEAD, ...STANDING_DOLLARS], table(s, false, true))
    const priced = s.rows.some((row) => row.cached !== undefined || row.names.some((n) => n.cached !== undefined))
    return priced && (room() ?? props.width) - w.reduce((t, n) => t + 2 + n, 0) >= STANDING_NAME_ROOM
  }
  return (
    <Section p={props.p} title="What every request carries">
      {props.s === null ? (
        <Line p={props.p} parts={[["measuring…", "muted"]]} />
      ) : props.s.rows.length === 0 ? (
        <Line p={props.p} parts={[[props.s.totalSteps === 0 ? "No steps in this period." : "Not available on this version of OpenCode.", "muted"]]} />
      ) : (
        <box flexDirection="column" rowGap={1} onSizeChange={function (this: BoxRenderable) { setRoom(this.width) }}>
          <box flexDirection="column">
            <Segments p={props.p} segments={standingHero(props.s)} />
            <Line p={props.p} wrap parts={[[standingNote(props.s), "muted"]]} />
            {/* With the prices off, or the catalog silent, the header says it: the band is the band of today. */}
            <Show when={props.cost !== undefined && "usd" in props.cost ? standingPriceNote(props.s) : undefined} keyed>
              {(note: string) => <Segments p={props.p} segments={clauses(note)} />}
            </Show>
          </box>
          <StackedBar p={props.p} rows={props.s.rows} width={props.width} />
          {/* Drawn again when `h` is pressed, for the nested rows name the files, and when the columns of dollars come or go: six rows are cheaper to draw again than to measure again. */}
          <Show when={STANDING_TABLE | (props.hidden ? STANDING_HIDDEN : 0) | (withColumns(props.s) ? STANDING_COLUMNS : 0)} keyed>
            {(state: number) => <Table p={props.p} head={state & STANDING_COLUMNS ? [...STANDING_HEAD, ...STANDING_DOLLARS] : STANDING_HEAD} rows={table(props.s, (state & STANDING_HIDDEN) > 0, (state & STANDING_COLUMNS) > 0)} rowGap={1} color={standingColorOf} empty="" />}
          </Show>
          <Show when={standingSkillsNote(props.s)} keyed>
            {(note: string) => <Line p={props.p} wrap parts={[[note, "muted"]]} />}
          </Show>
        </box>
      )}
    </Section>
  )
}

function FixedCost(props: { p: () => Palette; r: Report }) {
  return (
    <Section p={props.p} title="Cost to start a session">
      <Table
        p={props.p}
        head={["agent", "median tokens", "new sessions"]}
        rows={props.r.fixedCost.map((a): Row => ({ name: a.agent, figures: [fmt(a.median), fmt(a.samples)] }))}
        empty="No session started in this period."
      />
    </Section>
  )
}

function Advice(props: { p: () => Palette; list: Recommendation[] }) {
  return (
    <Section p={props.p} title="What to do">
      {props.list.length === 0 ? (
        <Line p={props.p} parts={[["No advice in this period.", "muted"]]} />
      ) : (
        <box flexDirection="column" rowGap={1}>
          {props.list.map((x) => (
            <box flexDirection="column">
              <Line p={props.p} wrap parts={[[x.figure]]} />
              <Line p={props.p} wrap parts={[[x.advice, "bold"]]} />
              {x.setting ? (
                <box flexDirection="row" flexWrap="wrap" columnGap={1}>
                  <text flexShrink={0} fg={props.p().muted}>setting:</text>
                  <text fg={props.p().accent}>{x.setting}</text>
                </box>
              ) : null}
            </box>
          ))}
        </box>
      )}
    </Section>
  )
}

/** Every section in one column, in the order of the page. Stacked, the two tables of shares share the width of their columns. */
function OneColumn(props: { p: () => Palette; r: Report; standing: Standing | null; hidden: boolean; cells: number; width: number }) {
  // The prices of both tables together: the widths are shared, so the column of one is as wide as the widest cell of either.
  const prices = priceCells([...props.r.byAgent, ...props.r.byModel])
  const shareW = widths(prices ? [...SHARE_HEAD, PRICE_HEAD] : SHARE_HEAD, [...props.r.byAgent, ...props.r.byModel].map((r, i) => shareRow(r, prices, i)))
  return (
    <box flexDirection="column" rowGap={1}>
      <Shares p={props.p} title="Tokens by agent" rows={props.r.byAgent} w={shareW} cells={props.cells} />
      <Shares p={props.p} title="Tokens by model" rows={props.r.byModel} w={shareW} cells={props.cells} />
      {props.r.session === undefined ? <Conversations p={props.p} r={props.r} hidden={props.hidden} /> : null}
      <Sources p={props.p} r={props.r} cells={props.cells} />
      {standingMeasured(props.r) ? <StandingSection p={props.p} s={props.standing} hidden={props.hidden} width={props.width} target={props.r.standing.target} cost={props.r.totals.cost} /> : null}
      <FixedCost p={props.p} r={props.r} />
      <Advice p={props.p} list={props.r.recommendations} />
    </box>
  )
}

/** The sections in two columns: agent, conversations, cost and advice on the left; model and sources on the right; a bar between; the standing cost as a full-width band below. */
function TwoColumns(props: { p: () => Palette; r: Report; standing: Standing | null; hidden: boolean; cells: number; width: number }) {
  const column = (children: JSX.Element) => (
    <box flexDirection="column" flexGrow={1} flexBasis={0} minWidth={0} rowGap={1}>{children}</box>
  )
  return (
    <box flexDirection="column" rowGap={1}>
      <box flexDirection="row">
        {column(
          <>
            {/* A column is narrow here: one cell, not two, between the figures leaves the names four more. */}
            <Shares p={props.p} title="Tokens by agent" rows={props.r.byAgent} gap={1} cells={props.cells} />
            {props.r.session === undefined ? <Conversations p={props.p} r={props.r} hidden={props.hidden} /> : null}
            <FixedCost p={props.p} r={props.r} />
            <Advice p={props.p} list={props.r.recommendations} />
          </>,
        )}
        <box marginLeft={2} border={["left"]} borderColor={props.p().border} customBorderChars={BAR} paddingLeft={2} />
        {column(
          <>
            <Shares p={props.p} title="Tokens by model" rows={props.r.byModel} gap={1} cells={props.cells} />
            <Sources p={props.p} r={props.r} cells={props.cells} />
          </>,
        )}
      </box>
      {standingMeasured(props.r) ? <StandingSection p={props.p} s={props.standing} hidden={props.hidden} width={props.width} target={props.r.standing.target} cost={props.r.totals.cost} /> : null}
    </box>
  )
}

// The lines of the header: the dates covered and the state of the page, then the two lines of totals.
const notes = (r: Report, loading: boolean, hidden: boolean): Part[] => [
  [formatRange(r.period, r.from, r.to), "muted"],
  [loading ? " · recalculating…" : ` · calculated ${TIME.format(r.generatedAt)}`, "muted"],
  ...(hidden ? [[" · names hidden", "muted"] as Part] : []),
]
const totals = (t: Report["totals"], inSession: boolean): Part[] => [
  [fmt(total(t.tokens)), "bold"],
  [" tokens", "muted"],
  [" · ", "muted"],
  [String(t.steps)],
  [" steps", "muted"],
  ...(inSession ? [] : ([[" · ", "muted"], [String(t.conversations)], [" conversations", "muted"]] as Part[])),
  [" · ", "muted"],
  [String(t.subagents)],
  [" sub-agents", "muted"],
]
const cache = (t: Report["totals"]): Part[] => {
  const all = total(t.tokens)
  return [
    [pct(all === 0 ? 0 : t.tokens.cacheRead / all)],
    [" is cache re-read", "muted"],
    [" · last 5 h: ", "muted"],
    [fmt(t.last5h.tokens)],
    [" at ", "muted"],
    [fmt(t.last5h.perHour)],
    [" an hour", "muted"],
  ]
}

// The footer: every key bold in the base color, what it does muted, three
// spaces between the groups and no dot between them.
const footerParts = (groups: HelpGroup[]): Part[] =>
  groups.flatMap((g, i): Part[] => [...(i > 0 ? [["   ", "muted"] as Part] : []), [g.keys, "bold"], [" ", "muted"], [g.does, "muted"]])

/** The page with a report in it. `r` never changes under it: a new report draws a new one. The tables are drawn again when the layout changes (the columns, or the cells of a bar), and then only. */
function Report(props: { p: () => Palette; r: Report; standing: Standing | null; hidden: boolean; loading: boolean; width: number }) {
  const inSession = props.r.session !== undefined
  const innerWidth = () => Math.max(0, props.width - 4)
  // The room of the column of price in the column of the page, at the gaps the tables draw with in two columns: one in the tables of shares, two in the sources, the larger of the two. The gap of two that one column draws with is not counted, nor the column of the conversations: a name there keeps a cell less.
  const shares = priceRoom([...props.r.byAgent, ...props.r.byModel], 1)
  const sources = props.r.sources
  const extra = Math.max(shares, "truncated" in sources ? 0 : priceRoom(sources, 2))
  const note = costNote(props.r.totals.cost, total(props.r.totals.tokens))
  return (
    <>
      <box flexDirection="column">
        <TitleRow p={props.p} period={props.r.period} inSession={inSession} session={props.r.session} hidden={props.hidden} />
        <Line p={props.p} parts={notes(props.r, props.loading, props.hidden)} />
        <Line p={props.p} parts={totals(props.r.totals, inSession)} />
        <Line p={props.p} parts={cache(props.r.totals)} />
        {note ? <Line p={props.p} wrap parts={costParts(note)} /> : null}
      </box>
      <box height={1} />
      <Show when={layoutFor(props.width, extra)} keyed>
        {(layout: Layout) =>
          layout.columns === 2 ? (
            <TwoColumns p={props.p} r={props.r} standing={props.standing} hidden={props.hidden} cells={layout.cells} width={innerWidth()} />
          ) : (
            <OneColumn p={props.p} r={props.r} standing={props.standing} hidden={props.hidden} cells={layout.cells} width={innerWidth()} />
          )
        }
      </Show>
    </>
  )
}

/** While a report is on its way: the page keeps its title and its switcher, so that it does not collapse on a change of period, and `h` is seen. */
function Pending(props: { p: () => Palette; period: ReportPeriod; inSession: boolean; hidden: boolean }) {
  return (
    <>
      <TitleRow p={props.p} period={props.period} inSession={props.inSession} />
      <Line p={props.p} parts={[[PENDING[props.period], "muted"], ...(props.hidden ? [[" · names hidden", "muted"] as Part] : [])]} />
    </>
  )
}

// What the page says when its keys were refused.
const KEYS_REFUSED = "The keys of this page could not be registered: the period, h, r and the scroll do nothing; esc still goes back."
const KEYS_AND_ESC_REFUSED = "The keys of this page could not be registered, esc included. Use the keys of OpenCode to leave it."

/** `back` is where Esc goes: the route the reader came from, kept by the entry of the plugin. */
export function UsagePage(props: { context: TuiContext; back: () => void; sessionId?: string }): JSX.Element {
  const dimensions = useTerminalDimensions()
  const [period, setPeriod] = createSignal<ReportPeriod>("24h")
  const [inSession, setInSession] = createSignal(Boolean(props.sessionId))
  const [hidden, setHidden] = createSignal(false)
  const [report, setReport] = createSignal<Report | null>(null)
  const [standing, setStanding] = createSignal<Standing | null>(null)
  const [code, setCode] = createSignal<string | null>(null)
  const [loading, setLoading] = createSignal(false)
  const lens = createLens(props.context.client, props.context.location?.directory)
  // A memo over the colors of the theme, so that a change of theme repaints the page.
  const palette = createMemo(() => paletteOf(props.context.theme))

  // Only the latest request may write the page: a slow answer for a period
  // the reader has already left is dropped.
  let request = 0
  // Leaving the page invalidates in-flight calls: nothing answers for a closed page.
  onCleanup(() => { request++ })
  const load = (p: ReportPeriod, session: boolean) => {
    const n = ++request
    setLoading(true)
    lens.report(p, session ? props.sessionId : undefined).then(
      (value) => batch(() => { if (n === request) { setReport(value); setCode(null); setLoading(false); setStanding(null); measure(n, value) } }),
      (e: unknown) => batch(() => { if (n === request) { setReport(null); setCode(errorCode(e)); setLoading(false); setStanding(null) } }),
    )
  }
  // The standing cost is measured once the report is drawn: the page never waits for it.
  const measure = (n: number, value: Report) => {
    // Outside a session the band is not drawn: the page asks OpenCode nothing for it.
    if (!standingMeasured(value)) return
    const samples = standingSamples(value.byAgent)
    if (samples.length === 0) { setStanding(standingOf([], [], value.totals.steps)); return }
    Promise.all([lens.standing(samples), lens.skills()]).then(
      ([usages, skills]) => { if (n === request) setStanding(standingOf(samples, usages, value.totals.steps, skills)) },
      // No measure at all: the band says it is not available, not a wait that never ends.
      () => { if (n === request) setStanding(standingOf(samples, [], value.totals.steps)) },
    )
  }
  // A new period or scope clears the page first: no old numbers under a new label.
  const turn = (dir: 1 | -1) => {
    const session = inSession()
    const next = nextPeriod(period(), dir, session ? SESSION_PERIODS : PERIODS)
    batch(() => { setPeriod(next); setReport(null); setCode(null); load(next, session) })
  }
  const toggleScope = () => {
    const nextSession = !inSession()
    const nextP: ReportPeriod = !nextSession && period() === "all" ? "24h" : period()
    batch(() => { setInSession(nextSession); setPeriod(nextP); setReport(null); setCode(null); load(nextP, nextSession) })
  }

  // `r` does nothing while a report is on its way: each one blocks the server
  // while it runs. The arrows still change the period; the stale answer is dropped.
  const refresh = () => {
    if (!loading()) load(period(), inSession())
  }

  // The scroll by key, through the ref. The keymap of the page runs before a
  // box that has the focus, so the keys answer with it and without it; a page
  // is the height of the viewport, a unit of the box.
  let scroll: ScrollBoxRenderable | undefined
  // A key asks the box only where the box can follow. A relative scroll that
  // cannot move stays with the box and is taken out of the next one: `up` at
  // the top costs a `down`. And while a report is on its way the page does not
  // overflow: `down` or `end` asked then brings the report at its end.
  const ask = (dir: 1 | -1, scrollBox: (box: ScrollBoxRenderable) => void) => {
    const box = scroll
    if (box && (dir < 0 ? box.scrollTop > 0 : box.scrollTop < box.scrollHeight - box.viewport.height)) scrollBox(box)
  }
  // Each answers to the key the views of the host bind, and under the name the
  // session gives its scroll: the host takes the keys of a command named as one
  // of its keybinds from the configuration, so a reader who rebound them finds
  // his keys here. Where both have one key (pageup by default), the first
  // answers: nothing moves twice.
  const lineUp = () => ask(-1, (box) => box.scrollBy(-1))
  const lineDown = () => ask(1, (box) => box.scrollBy(1))
  const scrollKeys: [key: string, name: string, title: string, run: () => void][] = [
    ["up", "session.line.up", "scroll up", lineUp],
    ["down", "session.line.down", "scroll down", lineDown],
    ["pageup", "session.page.up", "scroll one page up", () => ask(-1, (box) => box.scrollBy(-1, "viewport"))],
    ["pagedown", "session.page.down", "scroll one page down", () => ask(1, (box) => box.scrollBy(1, "viewport"))],
    ["home", "session.first", "scroll to the top", () => ask(-1, (box) => box.scrollTo(0))],
    ["end", "session.last", "scroll to the end", () => ask(1, (box) => box.scrollTo(Infinity))],
  ]

  // The keys of the page. A throw here would reach the boundary of the host,
  // which toasts on its own and blanks the page: it is caught here instead,
  // and Esc is bound alone, so that the reader is not shut in.
  const back = () => props.back()
  const [keysNote, setKeysNote] = createSignal<string | null>(null)
  try {
    props.context.keymap.layer(() => ({
      commands: [
        { id: "usage-lens.prev", title: "previous period", bind: "left", run: () => turn(-1) },
        { id: "usage-lens.next", title: "next period", bind: "right", run: () => turn(1) },
        ...(props.sessionId
          ? [{ id: "usage-lens.scope", title: "switch between this session and all", bind: "s", run: toggleScope }]
          : []),
        // The braces matter: without them the run answers `false` when it shows the names again, which the keymap reads as a key not taken.
        { id: "usage-lens.hide", title: "hide or show names", bind: "h", run: () => { setHidden((v) => !v) } },
        { id: "usage-lens.refresh", title: "recalculate", bind: "r", run: refresh },
        { id: "usage-lens.back", title: "back", bind: "escape", run: back },
        ...scrollKeys.flatMap(([key, name, title, run]) => [
          { id: `usage-lens.${key}`, title, bind: key, run },
          { id: name, title, run },
        ]),
        // `k` and `j` are the up and down of a box that has the focus, a fifth
        // of a page each and under no guard: the page takes the two keys first,
        // as its own line up and line down.
        { id: "usage-lens.k", title: "scroll up", bind: "k", run: lineUp },
        { id: "usage-lens.j", title: "scroll down", bind: "j", run: lineDown },
      ],
    }))
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    props.context.ui.toast.show({ variant: "error", message: `usage-lens: the keys of the page could not be registered (${reason})` })
    try {
      // Esc alone, as the statistics page binds it.
      props.context.keymap.layer(() => ({ commands: [{ bind: "escape", title: "back", run: back }] }))
      setKeysNote(KEYS_REFUSED)
    } catch {
      setKeysNote(KEYS_AND_ESC_REFUSED)
    }
  }

  onMount(() => load(period(), inSession()))

  return (
    <box width="100%" height="100%" flexDirection="column">
      <scrollbox flexGrow={1} minHeight={0} ref={(el: ScrollBoxRenderable) => (scroll = el)}>
        {/* The page takes the whole width of the terminal, two cells from each edge like the footer of the keys under it: a capped column in the middle left a wide terminal with empty margins. */}
        <box width="100%" flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}>
          {/* The notice of the keys, unless an error is on the page: that one stands alone, as the brief asks. */}
          <Show when={code() === null && keysNote()} keyed>
            {(note: string) => <Line p={palette} wrap parts={[[note, "error"]]} />}
          </Show>
          <Switch fallback={<Pending p={palette} period={period()} inSession={inSession()} hidden={hidden()} />}>
            {/* The error and nothing else: the keys at the bottom still work. It gives way to the
                line of the wait while `r` is answered, so that the press is seen. */}
            <Match when={loading() ? null : code()} keyed>
              {(c: string) => <Line p={palette} wrap parts={[[errorText(c), "error"]]} />}
            </Match>
            <Match when={report()} keyed>
              {(r: Report) => <Report p={palette} r={r} standing={standing()} hidden={hidden()} loading={loading()} width={dimensions().width} />}
            </Match>
          </Switch>
        </box>
      </scrollbox>
      <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
        <Line p={palette} parts={footerParts(helpGroups(Boolean(props.sessionId), inSession()))} />
      </box>
    </box>
  )
}

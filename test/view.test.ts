import { describe, expect, it } from "vitest"
import { barText, clauses, colorIndex, costNote, costParts, cutEnd, errorText, formatRange, helpGroups, huePlaces, layoutFor, nextPeriod, PRICE_HEAD, priceCells, priceRoom, reportPriced, shadeOf, stackedWidths, standingColumns, standingDollars, standingPrice, STANDING_NAME_ROOM, visibleFile, visibleProject, visibleTitle, type HelpGroup } from "../src/tui/view"
import { SESSION_PERIODS } from "../src/shared/contract"
import { STANDING_ROW_NAMES, type Standing } from "../src/tui/standing"
describe("view", () => {
  it("walks the periods in a circle", () => {
    expect(nextPeriod("24h", 1)).toBe("7d"); expect(nextPeriod("30d", 1)).toBe("24h"); expect(nextPeriod("24h", -1)).toBe("30d")
    expect(nextPeriod("30d", 1, SESSION_PERIODS)).toBe("all")
    expect(nextPeriod("all", 1, SESSION_PERIODS)).toBe("24h")
    expect(nextPeriod("24h", -1, SESSION_PERIODS)).toBe("all")
    expect(nextPeriod("all", -1, SESSION_PERIODS)).toBe("30d")
    expect(nextPeriod("all", -1)).toBe("24h")
  })
  it("hides names behind stable codes", () => {
    expect(visibleTitle("Root one", "ses_r1", false)).toBe("Root one")
    expect(visibleTitle("Root one", "ses_r1", true)).toMatch(/^conv #[0-9a-f]{6}$/)
    expect(visibleProject("sample-app", "p1", false)).toBe("sample-app")
    expect(visibleProject("sample-app", "p1", true)).toMatch(/^project #[0-9a-f]{6}$/)
  })
  it("shows the last two segments of a file, or its code", () => {
    expect(visibleFile("/home/u/code/alpha/AGENTS.md", false)).toBe("alpha/AGENTS.md")
    expect(visibleFile("CLAUDE.md", false)).toBe("CLAUDE.md")
    expect(visibleFile("C:\\Users\\u\\code\\alpha\\AGENTS.md", false)).toBe("alpha\\AGENTS.md")
    expect(visibleFile("\\\\server\\share\\x\\AGENTS.md", false)).toBe("x\\AGENTS.md")
    expect(visibleFile("/home/u/code/alpha/AGENTS.md", true)).toMatch(/^file #[0-9a-f]{6}$/)
  })
  it("explains every error", () => {
    expect(errorText("db_not_found")).toBe("The OpenCode database was not found. Set OPENCODE_DB if it lives elsewhere.")
    expect(errorText("db_schema_changed")).toBe("OpenCode changed its database and usage-lens has not caught up.")
    expect(errorText("too_slow")).toBe("The report took too long. Try a shorter period.")
    expect(errorText("rpc_unavailable")).toBe("This terminal cannot reach the server plugin.")
    expect(errorText("whatever")).toBe("Something went wrong.")
    expect(errorText("constructor")).toBe("Something went wrong.")   // an inherited member is not a code
  })
  it("gives the groups of the footer in order, without a dot, the same from the home screen and from a session but for s, on one line of 80 columns", () => {
    const joined = (gs: HelpGroup[]) => gs.map((g, i) => `${i === 0 ? "" : "   "}${g.keys} ${g.does}`).join("")
    const without = helpGroups(false, false)
    expect(without).toEqual([
      { keys: "← →", does: "period" },
      { keys: "↑ ↓", does: "scroll" },
      { keys: "h", does: "names" },
      { keys: "r", does: "refresh" },
      { keys: "esc", does: "back" },
    ])
    expect(joined(without)).toHaveLength(56)
    const inSession = helpGroups(true, true)
    const inAll = helpGroups(true, false)
    expect(inSession.map((g) => [g.keys, g.does])).toEqual([["← →", "period"], ["s", "all"], ["↑ ↓", "scroll"], ["h", "names"], ["r", "refresh"], ["esc", "back"]])
    expect(inAll.map((g) => [g.keys, g.does])).toEqual([["← →", "period"], ["s", "session"], ["↑ ↓", "scroll"], ["h", "names"], ["r", "refresh"], ["esc", "back"]])
    expect(joined(inSession)).toHaveLength(64)
    // From the home screen, the footer of a session without its `s`.
    expect(without).toEqual(inSession.filter((g) => g.keys !== "s"))
    for (const gs of [without, inSession, inAll]) {
      expect(joined(gs).length).toBeLessThanOrEqual(76)
      for (const g of gs) { expect(g.keys).not.toContain("·"); expect(g.does).not.toContain("·") }
    }
  })
  it("formats the range of every period, and avoids RangeError when from >= to", () => {
    const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" })
    const dayTime = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    const to = Date.UTC(2026, 11, 11, 15, 0)
    const hour = 3_600_000
    const oneDay = 86_400_000
    expect(formatRange("all", to, to)).toBe("all time")
    expect(formatRange("all", to + 1000, to)).toBe("all time")
    expect(formatRange("all", to - 2 * hour, to)).toBe(dayTime.formatRange(new Date(to - 2 * hour), new Date(to - 1)))
    expect(formatRange("all", to - oneDay, to)).toBe(dayTime.formatRange(new Date(to - oneDay), new Date(to - 1)))
    expect(formatRange("all", to - oneDay - 1, to)).toBe(day.formatRange(new Date(to - oneDay - 1), new Date(to - 1)))
    expect(formatRange("all", to - 5 * oneDay, to)).toBe(day.formatRange(new Date(to - 5 * oneDay), new Date(to - 1)))
    expect(formatRange("24h", to - oneDay, to)).toBe(dayTime.formatRange(new Date(to - oneDay), new Date(to - 1)))
    expect(formatRange("24h", to, to)).toBe(dayTime.formatRange(new Date(to), new Date(to)))
    expect(formatRange("7d", to - 7 * oneDay, to)).toBe(day.formatRange(new Date(to - 7 * oneDay), new Date(to - 1)))
    expect(formatRange("30d", to - 30 * oneDay, to)).toBe(day.formatRange(new Date(to - 30 * oneDay), new Date(to - 1)))
    expect(formatRange("7d", to + 1000, to)).toBe(day.formatRange(new Date(to + 1000), new Date(to + 1000)))
  })

  // Round 5, the design pass: the bar and the color of a row.
  it("fills a bar by eighths of a cell, and leaves the rest to the track", () => {
    expect(barText(0, 8)).toBe("")                                 // an empty part
    expect(barText(1, 8)).toBe("████████")                         // a full one
    expect(barText(0.5, 8)).toBe("████")                           // a half
    expect(barText(0.2, 8)).toBe("█▋")                             // 12.8 eighths, rounded up to 13: one cell and five eighths
    expect(barText(0.692, 8)).toBe("█████▌")                       // 44.3 eighths: five cells and a half
    expect(barText(0.0007, 8)).toBe("")                            // under half an eighth: nothing, as the figure says
    expect(barText(0.0079, 8)).toBe("▏")                           // half an eighth rounds up to one
    expect(barText(0.692, 3)).toBe("██▏")                          // 16.6 eighths on three cells
    expect(barText(0.692, 0)).toBe("")
    expect(barText(-1, 8)).toBe("")
    expect(barText(1.5, 8)).toBe("████████")
    expect(barText(NaN, 8)).toBe("")
    expect(barText(Infinity, 8)).toBe("████████")               // a part past one, infinity included: a full bar
    for (const width of [2, 3, 4, 6, 8]) for (let i = 0; i <= 20; i++) expect(barText(i / 20, width).length).toBeLessThanOrEqual(width)
  })
  it("splits a stacked bar across widths, keeping every positive part visible without overflow", () => {
    expect(stackedWidths([], 76)).toEqual([])
    expect(stackedWidths([0.6, 0.4], 0)).toEqual([0, 0])
    expect(stackedWidths([0.6, 0.4], -5)).toEqual([0, 0])
    expect(stackedWidths([0.6, 0.4], Infinity)).toEqual([0, 0])
    expect(stackedWidths([0, -1, NaN], 20)).toEqual([0, 0, 0])
    expect(stackedWidths([1], 76)).toEqual([76])
    expect(stackedWidths([0.996, 0.002, 0.002], 100)).toEqual([98, 1, 1])
    expect(stackedWidths([0.5, 0, NaN, 0.5], 10)).toEqual([5, 0, 0, 5])
    expect(stackedWidths([0.1, 0.4, 0.2, 0.3], 2)).toEqual([0, 1, 0, 1]) // narrower than active rows: largest 2 get 1 cell
    const parts = [0.467, 0.258, 0.164, 0.075, 0.022, 0.014]
    for (const width of [76, 96, 116]) {
      const cells = stackedWidths(parts, width)
      expect(cells.reduce((a, b) => a + b, 0)).toBe(width)
      for (const c of cells) expect(c).toBeGreaterThanOrEqual(1)
    }
    // Many tiny segments alongside one dominant segment never overflow width
    const tiny = [0.9, 0.05, 0.04, 0.004, 0.003, 0.003]
    for (const width of [3, 6, 76, 96, 116]) {
      const cells = stackedWidths(tiny, width)
      expect(cells.reduce((a, b) => a + b, 0)).toBe(width)
      if (width >= tiny.length) for (const c of cells) expect(c).toBeGreaterThanOrEqual(1)
    }
  })
  it("gives the leftover cells of a stacked bar to the segment nearest its exact share", () => {
    // exact shares 3.2, 2.8, 2.0 on 8 cells: the floors leave one cell, and 2.8 is the nearest below
    expect(stackedWidths([0.4, 0.35, 0.25], 8)).toEqual([3, 3, 2])
    expect(stackedWidths([0.4, 0.35, 0.25], 6)).toEqual([2, 2, 2])
  })
  it("places a name in a palette from the name alone", () => {
    const names = ["build", "explore", "plan", "general", "opencode", "review", "read", "shell", "edit", "prompt", "grep", "skill", "notice", "subagent result", "glm-5.4", "claude-sonnet-4-5#thinking", "claude-haiku-4-5", "", "É", "a b"]
    for (const size of [1, 2, 3, 4, 5, 6, 7, 8, 9]) for (const name of names) {
      const i = colorIndex(name, size)
      expect(Number.isInteger(i)).toBe(true)
      expect(i).toBeGreaterThanOrEqual(0)
      expect(i).toBeLessThan(size)                                 // a palette with fewer colors than names: still inside
    }
    expect(colorIndex("build", 0)).toBe(0)                         // a theme with no color: never NaN
    for (const name of names) expect(colorIndex(name, 5)).toBe(colorIndex(name, 5))   // the same for the same name
    // A few names known to differ in the five colors of the theme of OpenCode, and in six.
    expect(new Set(["build", "explore", "general", "opencode"].map((n) => colorIndex(n, 5))).size).toBe(4)
    expect(new Set(["build", "explore", "plan", "general"].map((n) => colorIndex(n, 6))).size).toBe(4)
  })

  // The band of the standing cost: six rows, a hue of its own for each while the palette has one for each.
  it("gives the six rows of the band a hue of their own for every palette that has a hue for each", () => {
    expect([...STANDING_ROW_NAMES]).toEqual(["Agent prompt", "Instructions", "Tools", "Skills list", "OpenCode instructions", "Other"])
    for (let size = 6; size <= 16; size++) {
      const places = huePlaces(STANDING_ROW_NAMES, size)
      expect(new Set(places).size, String(size)).toBe(6)
      for (const place of places) { expect(place, String(size)).toBeGreaterThanOrEqual(0); expect(place, String(size)).toBeLessThan(size) }
    }
    // Without the move, "OpenCode instructions" and "Other" hash to one hue in ten: the first of the list keeps it, the second takes the next free one.
    expect(colorIndex("OpenCode instructions", 10)).toBe(colorIndex("Other", 10))
    expect(huePlaces(STANDING_ROW_NAMES, 10)).toEqual([3, 7, 5, 2, 6, 8])
  })
  it("leaves the last of the list without a hue of its own where the palette has fewer hues than rows, and every row with no hue at all", () => {
    expect(huePlaces(STANDING_ROW_NAMES, 5)).toEqual([3, 2, 0, 4, 1, -1])   // the five colors of the theme of OpenCode: Other is the one left
    expect(huePlaces(STANDING_ROW_NAMES, 1)).toEqual([0, -1, -1, -1, -1, -1])
    expect(huePlaces(STANDING_ROW_NAMES, 0)).toEqual([-1, -1, -1, -1, -1, -1])
    expect(huePlaces([], 8)).toEqual([])
  })

  // Colors as the theme of OpenCode declares them (0..1 per channel, as RGBA): the steps of a hue, in the dark and in the light.
  const rgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 } }
  const DARK = { back: rgb("#080808"), blue: { 100: "#f1f4ff", 200: "#93a2b7", 300: "#6d7a8d", 400: "#7699fe", 500: "#426097", 600: "#23344b", 700: "#162333", 800: "#0d1621", 900: "#050a12" } }
  const LIGHT = { back: rgb("#ffffff"), blue: { 100: "#1b1f2e", 200: "#6e7380", 300: "#9ba1b2", 400: "#6c8ffe", 500: "#b9c9f5", 600: "#d3ddf8", 700: "#eaf0ff", 800: "#f4f7ff", 900: "#fbfcff" }, green: { 100: "#1b2e1b", 200: "#6d7e6d", 300: "#99b099", 400: "#62ec62", 500: "#b8eab8", 600: "#dafbda", 700: "#eafdea", 800: "#f6fff6", 900: "#fbfffb" } }
  const scale = (s: Record<string, string>) => Object.fromEntries(Object.entries(s).map(([k, v]) => [Number(k), rgb(v)])) as Record<number, ReturnType<typeof rgb>>
  const lum = (c: { r: number; g: number; b: number }) => { const f = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
  const contrast = (a: ReturnType<typeof rgb>, b: ReturnType<typeof rgb>) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }

  it("keeps the vivid shade of a hue when it reads on the background, and takes the nearest one that does when it does not", () => {
    expect(shadeOf(scale(DARK.blue), DARK.back, DARK.back)).toEqual(scale(DARK.blue)[400])      // 7.4:1 on the dark background
    expect(shadeOf(scale(LIGHT.blue), LIGHT.back, LIGHT.back)).toEqual(scale(LIGHT.blue)[400]) // 3.0:1 on white: kept
    expect(shadeOf(scale(LIGHT.green), LIGHT.back, LIGHT.back)).toEqual(scale(LIGHT.green)[200]) // 400 is 1.5:1 on white: 300 and 500 are no better, 200 reads at 4.3:1
    const gruvboxRed = scale({ 100: "#f87e6b", 200: "#fb4934", 300: "#dc3927", 400: "#bd2919", 500: "#a0190b" })
    expect(shadeOf(gruvboxRed, rgb("#282828"), DARK.back)).toEqual(gruvboxRed[300])            // 400 is 2.5:1 there; the next shade keeps 3.3:1
  })
  it("falls back when no shade of the hue reads on the background, or the hue has none", () => {
    const pale = scale({ 100: "#fdeaea", 400: "#fbdada", 900: "#fffbfb" })
    const fallback = rgb("#101010")
    expect(shadeOf(pale, LIGHT.back, fallback)).toBe(fallback)
    expect(shadeOf({}, LIGHT.back, fallback)).toBe(fallback)
  })
  // Round 6, the review of the page half: the cut of a name, the layout by the width of the terminal.
  it("cuts a text at its end with one ellipsis when it does not fit the room, and leaves it whole when it does", () => {
    const name = "claude-sonnet-4-5#thinking"
    expect(cutEnd(name, 26)).toBe(name)
    expect(cutEnd(name, 40)).toBe(name)
    expect(cutEnd(name, 10)).toBe("claude-so…")
    expect(cutEnd(name, 16)).toBe("claude-sonnet-4…")
    expect(cutEnd(name, 1)).toBe("…")
    expect(cutEnd(name, 0)).toBe("")
    expect(cutEnd("glm-5.4", 10)).toBe("glm-5.4")
    expect(cutEnd("😀😀😀😀", 3)).toBe("😀😀…")                  // by characters, not by the units of UTF-16
  })
  it("lays the page out by the width: the columns, and the cells of a bar", () => {
    const widths = [[45, 1, 0], [52, 1, 4], [59, 1, 4], [60, 1, 8], [99, 1, 8], [100, 2, 4], [114, 2, 4], [115, 2, 6], [119, 2, 6], [120, 2, 8], [140, 2, 8], [149, 2, 8], [150, 2, 12], [179, 2, 12], [180, 2, 16], [239, 2, 16], [240, 2, 20], [340, 2, 20]] as const
    for (const [width, columns, cells] of widths) { expect(layoutFor(width).columns, String(width)).toBe(columns); expect(layoutFor(width).cells, String(width)).toBe(cells) }
    // The same layout is the same object: the tables of the columns are drawn again when it changes; the table of the band also when the width brings or takes its columns of dollars.
    expect(layoutFor(100)).toBe(layoutFor(114))
    expect(layoutFor(114)).not.toBe(layoutFor(115))
    expect(layoutFor(115)).toBe(layoutFor(119))
    expect(layoutFor(119)).not.toBe(layoutFor(120))
    expect(layoutFor(120)).toBe(layoutFor(149))
    expect(layoutFor(149)).not.toBe(layoutFor(150))
    expect(layoutFor(150)).toBe(layoutFor(179))
    expect(layoutFor(179)).not.toBe(layoutFor(180))
    expect(layoutFor(180)).toBe(layoutFor(239))
    expect(layoutFor(239)).not.toBe(layoutFor(240))
    expect(layoutFor(240)).toBe(layoutFor(400))
    expect(layoutFor(0)).toBe(layoutFor(51))
  })
  it("lays the page out as a terminal narrower in each of its columns when they carry cells more, those of a column of price", () => {
    // Seven cells more in a column of the page (a column of six and the gap before it): two columns need fourteen more, and so does each step of a bar in two columns.
    for (const width of [114, 120, 128, 129, 133, 134, 163, 164, 193, 194, 253, 254, 400]) expect(layoutFor(width, 7), String(width)).toBe(layoutFor(width - 14))
    // In one column the seven cells come once: the bars of eight cells begin at 67, and two columns never below 114.
    expect(layoutFor(66, 7)).toEqual({ columns: 1, cells: 4 })
    expect(layoutFor(67, 7)).toEqual({ columns: 1, cells: 8 })
    expect(layoutFor(113, 7)).toEqual({ columns: 1, cells: 8 })
    expect(layoutFor(114, 7)).toEqual({ columns: 2, cells: 4 })
    // At 80 columns the page has the room: the layout of today, the same object.
    expect(layoutFor(80, 7)).toBe(layoutFor(80))
    expect(layoutFor(80, 9)).toBe(layoutFor(80))
    expect(layoutFor(100, 0)).toBe(layoutFor(100))
  })
  it("gives a shade that keeps 3:1 whenever the hue has one", () => {
    // Every hue of the theme of OpenCode, in both modes, as the plugin sees it.
    const themes = [
      { back: DARK.back, hues: [["#f1f4ff", "#93a2b7", "#6d7a8d", "#7699fe", "#426097", "#23344b", "#162333", "#0d1621", "#050a12"], ["#f7f2ff", "#af9eba", "#7d7492", "#a383e2", "#685588", "#3b3347", "#241e2c", "#130f18", "#0c080e"], ["#f1f1f1", "#c5cfc5", "#8f9c8f", "#9ee77a", "#499049", "#2c422c", "#1f2e1f", "#131a13", "#090d09"], ["#f6f0eb", "#b09c8d", "#807770", "#ecb081", "#896b50", "#42372c", "#2c241d", "#1b1612", "#0d0907"], ["#fff2f2", "#b09492", "#90706f", "#ef6c6c", "#90494a", "#4a2e2e", "#2e1f1f", "#1a1313", "#0d0909"]] },
      { back: LIGHT.back, hues: [["#1b1f2e", "#6e7380", "#9ba1b2", "#6c8ffe", "#b9c9f5", "#d3ddf8", "#eaf0ff", "#f4f7ff", "#fbfcff"], ["#231b2e", "#74707c", "#a29dae", "#9d78df", "#cdbee7", "#e8e0f8", "#f0ebfa", "#f8f5fc", "#fcfbfe"], ["#1b2e1b", "#6d7e6d", "#99b099", "#62ec62", "#b8eab8", "#dafbda", "#eafdea", "#f6fff6", "#fbfffb"], ["#2e241b", "#7d7670", "#afa49d", "#c4713a", "#e8c7ad", "#f0dcce", "#fcf2ea", "#fdf8f4", "#fefdfb"], ["#2e1b1b", "#7e6d6d", "#b09999", "#ec6262", "#eab8b8", "#fbdada", "#fdeaea", "#fff6f6", "#fffbfb"]] },
    ]
    for (const t of themes) for (const hue of t.hues) {
      const s = scale(Object.fromEntries([100, 200, 300, 400, 500, 600, 700, 800, 900].map((step, i) => [step, hue[i]])))
      const best = Math.max(...Object.values(s).map((c) => contrast(c, t.back)))
      const chosen = shadeOf(s, t.back, t.back)
      if (best >= 3) expect(contrast(chosen, t.back)).toBeGreaterThanOrEqual(3)
      else expect(chosen).toBe(t.back)
    }
  })
})

describe("costNote", () => {
  it("says nothing without a cost", () => { expect(costNote(undefined, 27_140)).toBe("") })
  it("says when the price list did not answer", () => { expect(costNote({ unavailable: true }, 27_140)).toBe("Cost at list price: the catalog of models did not answer.") })
  it("writes the cost, and the tokens without a price when there are some", () => {
    expect(costNote({ usd: 12.4, unpriced: 0 }, 27_140)).toBe("$12.40 at list price")
    expect(costNote({ usd: 0.01665, unpriced: 9_000 }, 27_140)).toBe("$0.02 at list price · no price for 33.2 % of the tokens")
    expect(costNote({ usd: 0.01665, unpriced: 9_000 }, 0)).toBe("$0.02 at list price")
  })
  it("says under 0.1 % when the share without a price rounds to nothing", () => {
    expect(costNote({ usd: 305.1, unpriced: 400 }, 1_370_000_000)).toBe("$305.10 at list price · no price for under 0.1 % of the tokens")
  })
  it("says when no model of the period has a price", () => {
    expect(costNote({ usd: 0, unpriced: 27_140 }, 27_140)).toBe("Cost at list price: no model of this period has a price.")
  })
})

describe("priceCells", () => {
  it("draws no column when no row carries a cost: the page of today, with no empty cell", () => {
    expect(priceCells([])).toBeUndefined()
    expect(priceCells([{}, {}])).toBeUndefined()
  })
  it("writes the dollars of a row that carries a cost and an empty cell for one that does not; a cost of zero is a price", () => {
    expect(priceCells([{ cost: 12.4 }, {}, { cost: 0 }, { cost: 0.004 }, { cost: 1234.5 }])).toEqual(["$12.40", "", "$0.00", "<$0.01", "$1,234.50"])
  })
  it("takes the room of its column from the table: nothing without a column, else the gap before it and the width of the widest of its cells and of its heading", () => {
    expect(priceRoom([{}, {}], 1)).toBe(0)
    expect(priceRoom([{ cost: 0 }, {}], 1)).toBe(6)     // the cell of five, as wide as the heading of five
    expect(priceRoom([{ cost: 12.4 }, { cost: 1234.5 }], 2)).toBe(11)
  })
  it("heads the column of the dollars with price", () => {
    expect(PRICE_HEAD).toBe("price")
  })
})

describe("costParts", () => {
  it("gives the figure the base color and the rest the muted one; a sentence stays muted whole", () => {
    expect(costParts("$12.40 at list price · no price for 2 % of the tokens")).toEqual([["$12.40", "base"], [" at list price · no price for 2 % of the tokens", "muted"]])
    expect(costParts("<$0.01 at list price")).toEqual([["<$0.01", "base"], [" at list price", "muted"]])
    expect(costParts("Cost at list price: no model of this period has a price.")).toEqual([["Cost at list price: no model of this period has a price.", "muted"]])
    expect(costParts("Cost at list price: the catalog of models did not answer.")).toEqual([["Cost at list price: the catalog of models did not answer.", "muted"]])
  })
})

describe("reportPriced", () => {
  it("is true only when the report priced something: the prices on and the catalog answered", () => {
    expect(reportPriced(undefined)).toBe(false)             // the prices off
    expect(reportPriced({ unavailable: true })).toBe(false)  // the catalog silent
    expect(reportPriced({ usd: 0, unpriced: 27_140 })).toBe(true)
  })
})

// The dollars of the band (issue #8): what a row or an item says of them, where the two columns stand, and how a sentence breaks.
describe("the dollars of the band", () => {
  // A band with the prices of its rows and of their items alone: the rule reads nothing else of it.
  const band = (rows: { cached?: number; uncached?: number; names?: { cached?: number; uncached?: number }[] }[]): Standing => ({ rows }) as unknown as Standing
  it("writes the dollars of one request as two cells, and none without a price of both kinds", () => {
    expect(standingPrice({ cached: 0.0128, uncached: 0.1276875 })).toEqual(["$0.0128", "$0.13"])
    expect(standingPrice({ cached: 0.0000133, uncached: 0.000133 })).toEqual(["<$0.0001", "$0.0001"])   // four decimals under ten cents
    expect(standingPrice({ cached: 0, uncached: 0 })).toEqual(["$0.0000", "$0.0000"])                   // zero is a price
    expect(standingPrice({})).toBeUndefined()
    expect(standingPrice({ cached: 0.0128 })).toBeUndefined()
    expect(standingPrice({ uncached: 0.13 })).toBeUndefined()
  })
  it("gives a row or an item two cells with the columns, else a line under it; without a price, empty cells or nothing", () => {
    expect(standingDollars({ cached: 0.0128, uncached: 0.1276875 }, true)).toEqual({ cells: ["$0.0128", "$0.13"] })
    expect(standingDollars({ cached: 0.0128, uncached: 0.1276875 }, false)).toEqual({ under: "$0.0128 at the cached price · $0.13 at the uncached price" })
    expect(standingDollars({ cached: 0.0000133, uncached: 0.000133 }, false)).toEqual({ under: "<$0.0001 at the cached price · $0.0001 at the uncached price" })
    expect(standingDollars({}, true)).toEqual({ cells: ["", ""] })
    expect(standingDollars({}, false)).toEqual({})
    expect(standingDollars({ cached: 0.0128 }, true)).toEqual({ cells: ["", ""] })                     // one price of the two: none
    expect(standingDollars({ cached: 0.0128 }, false)).toEqual({})
  })
  it("gives a prompt of an agent no dollars for one request, where its tokens for one request are not shown either: empty cells with the columns, nothing without", () => {
    expect(standingDollars({ cached: 0.0003, uncached: 0.003 }, true, false)).toEqual({ cells: ["", ""] })
    expect(standingDollars({ cached: 0.0003, uncached: 0.003 }, false, false)).toEqual({})
  })
  it("stands the two columns from the room the name keeps beside them, and not under it, and never where nothing carries dollars", () => {
    // The five columns of figures of the band on the fixture of the harness: 47 cells, each followed by a gap of two: 57.
    const cells = [11, 13, 7, 8, 8]
    const priced = band([{ cached: 0.0128, uncached: 0.13, names: [{}] }])
    expect(STANDING_NAME_ROOM).toBe(40)
    expect(standingColumns(priced, 96, cells, 2)).toBe(false)      // the band at 100 columns: the name would keep 39
    expect(standingColumns(priced, 97, cells, 2)).toBe(true)       // at 101 columns: 40
    expect(standingColumns(priced, 236, cells, 2)).toBe(true)
    // A wider column, a cell more before the columns stand.
    expect(standingColumns(priced, 97, [11, 13, 7, 8, 9], 2)).toBe(false)
    expect(standingColumns(priced, 98, [11, 13, 7, 8, 9], 2)).toBe(true)
    // An item alone carries dollars: the columns stand all the same.
    expect(standingColumns(band([{ names: [{ cached: 0.0002, uncached: 0.002 }] }]), 97, cells, 2)).toBe(true)
    // Nothing carries dollars: never, whatever the width.
    expect(standingColumns(band([{ names: [] }]), 300, cells, 2)).toBe(false)
    expect(standingColumns(band([{ names: [{}, {}] }]), 300, cells, 2)).toBe(false)
    expect(standingColumns(band([]), 300, cells, 2)).toBe(false)
  })
})

describe("clauses", () => {
  it("breaks a sentence after a comma or a semicolon, and leaves one without either whole", () => {
    expect(clauses("Priced at glm-5.4#max and glm-5.3-flash at list price; opencode has no price.")).toEqual(["Priced at glm-5.4#max and glm-5.3-flash at list price;", "opencode has no price."])
    expect(clauses("at 10k: about 42M tokens less carried in the period, $0.42 at the cached price")).toEqual(["at 10k: about 42M tokens less carried in the period,", "$0.42 at the cached price"])
    expect(clauses("Measured on 4 agents, 100.0 % of the steps, as the context stands now.")).toEqual(["Measured on 4 agents,", "100.0 % of the steps,", "as the context stands now."])
    expect(clauses("$0.0128 at the cached price · $0.13 at the uncached price")).toEqual(["$0.0128 at the cached price · $0.13 at the uncached price"])
    // A comma that separates thousands is not a clause.
    expect(clauses("at 10k: about 1,234k tokens less carried in the period, $0.42 at the cached price")).toEqual(["at 10k: about 1,234k tokens less carried in the period,", "$0.42 at the cached price"])
    expect(clauses("")).toEqual([])
    // Joined by a space, the clauses give the sentence back.
    for (const text of ["a; b", "a, b", "a, b, c; d.", "one", ""]) expect(clauses(text).join(" ")).toBe(text)
  })
})

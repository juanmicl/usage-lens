// Number formatting and privacy masking for the /usage-lens page.

const UNITS: [number, string][] = [
  [1e9, "b"],
  [1e6, "M"],
  [1e3, "k"],
]

/** Compact count: 1_370_000_000 -> "1.37b", 13_840 -> "13.84k", 999 -> "999". */
export function fmt(n: number): string {
  // Below a thousand, one decimal at most: an attribution is fractional, and
  // `String(n)` printed all fifteen of its digits ("164.52496333178942").
  if (!(n >= 1000)) {
    const r = Math.round(n * 10) / 10
    return r === 1000 ? "1k" : String(r)
  }
  let i = UNITS.findIndex(([unit]) => n >= unit)
  let text = (n / UNITS[i][0]).toFixed(2)
  // Rounded up to the next order: fall back to the larger unit ("999999" -> "1M")
  while (text === "1000.00" && i > 0) text = (n / UNITS[--i][0]).toFixed(2)
  return text.replace(/\.?0+$/, "") + UNITS[i][1]
}

/** Share 0..1 as one decimal with a percent sign: 0.692 -> "69.2 %". */
export function pct(x: number): string {
  return (x * 100).toFixed(1) + " %"
}

/** Dollars with two decimals: 12.4 -> "$12.40", 1234.5 -> "$1,234.50"; under a cent from above, "<$0.01"; 0 and anything that is not above it, "$0.00". */
export function fmtUsd(n: number): string {
  if (!(n > 0)) return "$0.00"
  if (n < 0.01) return "<$0.01"
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** Dollars fine: what `fmtUsd` writes from ten cents on; under it and from a hundredth of a cent, four decimals ("$0.0032"); under that, "<$0.0001" above zero and "$0.0000" at zero. */
export function fmtUsdFine(n: number): string {
  if (n >= 0.1) return fmtUsd(n)
  if (!(n > 0)) return "$0.0000"
  if (n < 0.0001) return "<$0.0001"
  return "$" + n.toFixed(4)
}

/** Stable anonymous label: FNV-1a of the id as six hex digits, "conv #a1b2c3". */
export function hiddenName(prefix: string, id: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  const hex = (hash & 0xffffff).toString(16).padStart(6, "0")
  return `${prefix} #${hex}`
}

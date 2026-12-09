// Number formatting and privacy masking for the /usage-lens page.

const UNITS: [number, string][] = [
  [1e9, "b"],
  [1e6, "m"],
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
  // Rounded up to the next order: fall back to the larger unit ("999999" -> "1m")
  while (text === "1000.00" && i > 0) text = (n / UNITS[--i][0]).toFixed(2)
  return text.replace(/\.?0+$/, "") + UNITS[i][1]
}

/** Compact count without decimals, for the footer: 1_940_000_000 -> "2b", 40_510_000 -> "41m", 820 -> "820". */
export function fmtWhole(n: number): string {
  if (!(n >= 1000)) {
    const r = Math.round(n)
    return r === 1000 ? "1k" : String(r)
  }
  let i = UNITS.findIndex(([unit]) => n >= unit)
  let text = String(Math.round(n / UNITS[i][0]))
  // Rounded up to the next order: fall back to the larger unit ("999_949" -> "1m")
  while (text === "1000" && i > 0) text = String(Math.round(n / UNITS[--i][0]))
  return text + UNITS[i][1]
}

/** Share 0..1 as one decimal with a percent sign: 0.692 -> "69.2 %". */
export function pct(x: number): string {
  return (x * 100).toFixed(1) + " %"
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

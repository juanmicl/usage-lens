import { describe, expect, it } from "vitest"
import { fmt, fmtWhole, hiddenName, pct } from "../src/shared/format"
describe("fmt", () => {
  it("compacts counts", () => {
    expect(fmt(1_370_000_000)).toBe("1.37b")
    expect(fmt(43_050_000)).toBe("43.05m")
    expect(fmt(999_949)).toBe("999.95k")
    expect(fmt(999_999)).toBe("1m")
    expect(fmt(1_000_000)).toBe("1m")
    expect(fmt(13_840)).toBe("13.84k")
    expect(fmt(999)).toBe("999")
    expect(fmt(0)).toBe("0")
  })
  it("keeps one decimal at most below a thousand", () => {
    expect(fmt(164.52496333178942)).toBe("164.5")
    expect(fmt(0.5)).toBe("0.5")
    expect(fmt(999.96)).toBe("1k")
    expect(fmt(NaN)).toBe("NaN")
  })
})
describe("fmtWhole", () => {
  it("compacts counts without decimals", () => {
    expect(fmtWhole(1_940_000_000)).toBe("2b")
    expect(fmtWhole(40_510_000)).toBe("41m")
    expect(fmtWhole(19_130)).toBe("19k")
    expect(fmtWhole(820)).toBe("820")
    expect(fmtWhole(999_949)).toBe("1m")
    expect(fmtWhole(NaN)).toBe("NaN")
  })
})
describe("pct", () => {
  it("prints one decimal with a space", () => {
    expect(pct(0.692)).toBe("69.2 %")
    expect(pct(0.0488)).toBe("4.9 %")
    expect(pct(0)).toBe("0.0 %")
  })
})
describe("hiddenName", () => {
  it("gives a stable code per id", () => {
    expect(hiddenName("conv", "ses_r1")).toMatch(/^conv #[0-9a-f]{6}$/)
    expect(hiddenName("conv", "ses_r1")).toBe(hiddenName("conv", "ses_r1"))
    expect(hiddenName("conv", "ses_r1")).not.toBe(hiddenName("conv", "ses_r2"))
    expect(hiddenName("project", "p1")).toMatch(/^project #[0-9a-f]{6}$/)
  })
})

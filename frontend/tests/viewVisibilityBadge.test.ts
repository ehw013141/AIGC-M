import { describe, it, expect } from "vitest"
import { resolveViewBadge } from "../src/prompt/builders/photography/viewVisibility"

describe("resolveViewBadge: 视野裁剪徽标显隐", () => {
  it("Back 恒显：全身景别也提示", () => {
    const badge = resolveViewBadge("Back-Facing", "full body shot")
    expect(badge).not.toBeNull()
    expect(badge!.tier).toBe("pure_back")
    expect(badge!.label).toContain("纯背影")
  })

  it("Back 恒显：特写景别同样提示", () => {
    const badge = resolveViewBadge("Back-Facing", "close-up portrait shot")
    expect(badge).not.toBeNull()
    expect(badge!.tier).toBe("pure_back")
  })

  it("Over 非全身（半身/七分身/特写）显示", () => {
    for (const shot of [
      "close-up portrait shot",
      "medium waist-up portrait from the natural waist up",
      "mid-thigh American shot",
    ]) {
      const badge = resolveViewBadge("Over-Shoulder", shot)
      expect(badge).not.toBeNull()
      expect(badge!.tier).toBe("over_shoulder")
      expect(badge!.label).toContain("越肩回眸")
    }
  })

  it("Over 全身/远景不显示（无实际面部裁剪）", () => {
    expect(resolveViewBadge("Over-Shoulder", "full body shot")).toBeNull()
    expect(resolveViewBadge("Over-Shoulder", "wide establishing environmental shot")).toBeNull()
  })

  it("Front / Side 不显示", () => {
    expect(resolveViewBadge("Front-Facing", "close-up portrait shot")).toBeNull()
    expect(resolveViewBadge("Side-Profile", "mid-thigh American shot")).toBeNull()
    expect(resolveViewBadge("Three-Quarter", "full body shot")).toBeNull()
    expect(resolveViewBadge("", "close-up portrait shot")).toBeNull()
  })
})

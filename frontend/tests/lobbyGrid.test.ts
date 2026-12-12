import { describe, expect, it } from "vitest"
import type { PackSummary } from "../src/types/packs"
import {
  COVER_GRADIENT_GROUPS,
  LOBBY_EMPTY_COPY,
  WHEEL_THROTTLE_MS,
  cardTransform,
  clampFocus,
  coverGradientIndex,
  deriveLobbyStatus,
  edgeFocus,
  ghostNumber,
  moveFocus,
  packAriaLabel,
  packDisplayName,
  packSubtitle,
  shouldRenderImg,
  shouldThrottleWheel,
  sortPacks,
  statsBadges,
} from "../src/utils/lobbyGrid"

/* ==========================================================================
 * UI-1a：大厅卡片流纯逻辑
 * 不触网、不碰 DOM。
 * ========================================================================== */

const makePack = (id: string, order: number, overrides: Partial<PackSummary> = {}): PackSummary => ({
  id,
  manifest: { id, name: `包 ${id}`, order },
  stats: { sets: 1, items: 2, scenes: 3 },
  cover_url: null,
  ...overrides,
})

describe("coverGradientIndex", () => {
  it("始终落在 0..4 五组渐变内", () => {
    const ids = [
      "pack-salt-flat",
      "pack-night-atelier",
      "pack-rain-alley",
      "pack-empty-shell",
      "",
      "x",
      "中文包名",
    ]
    for (const id of ids) {
      const index = coverGradientIndex(id)
      expect(Number.isInteger(index)).toBe(true)
      expect(index).toBeGreaterThanOrEqual(0)
      expect(index).toBeLessThan(COVER_GRADIENT_GROUPS)
    }
  })

  it("同一 id 结果稳定，不同 id 覆盖多于一组", () => {
    expect(coverGradientIndex("pack-rain-alley")).toBe(coverGradientIndex("pack-rain-alley"))
    const groups = new Set(
      [
        "pack-salt-flat",
        "pack-night-atelier",
        "pack-rain-alley",
        "pack-dust-bloom",
        "pack-concrete-yard",
        "pack-paper-hotel",
        "pack-glass-orchard",
        "pack-empty-shell",
        "pack-copper-tide",
      ].map(coverGradientIndex)
    )
    expect(groups.size).toBeGreaterThan(1)
  })

  it("空/非字符串兜底为 0", () => {
    expect(coverGradientIndex("")).toBe(0)
    expect(coverGradientIndex(null)).toBe(0)
    expect(coverGradientIndex(undefined)).toBe(0)
  })
})

describe("cardTransform 偏移矩阵", () => {
  const matrix = [0, 1, -1, 2, -2, 3, -3, 5, -5]

  it("焦点卡（offset 0）为基准态", () => {
    const t = cardTransform(0)
    expect(t.translateX).toBe(0)
    expect(t.translateZ).toBe(0)
    expect(t.rotateY).toBe(0)
    expect(t.scale).toBe(1)
    expect(t.opacity).toBe(1)
    expect(t.brightness).toBe(1)
    expect(t.blur).toBe(0)
    expect(t.zIndex).toBe(30)
    expect(t.pointerEvents).toBe("auto")
    expect(t.hidden).toBe(false)
    expect(t.style.transform).toContain("translate(-50%, -50%)")
    expect(t.style.filter).toBe("brightness(1) blur(0px)")
  })

  it("±1 邻卡：330px / -110px / ∓16deg / .82 / .68 / brightness .72 / blur .4px", () => {
    const right = cardTransform(1)
    expect(right.translateX).toBe(330)
    expect(right.translateZ).toBe(-110)
    expect(right.rotateY).toBe(-16)
    expect(right.scale).toBe(0.82)
    expect(right.opacity).toBe(0.68)
    expect(right.brightness).toBe(0.72)
    expect(right.blur).toBe(0.4)
    expect(right.zIndex).toBe(20)

    const left = cardTransform(-1)
    expect(left.translateX).toBe(-330)
    expect(left.rotateY).toBe(16)
    expect(left.scale).toBe(0.82)
    expect(left.opacity).toBe(0.68)
  })

  it("±2 远邻卡：600px / -220px / ∓24deg / .66 / .34 / brightness .55", () => {
    const right = cardTransform(2)
    expect(right.translateX).toBe(600)
    expect(right.translateZ).toBe(-220)
    expect(right.rotateY).toBe(-24)
    expect(right.scale).toBe(0.66)
    expect(right.opacity).toBe(0.34)
    expect(right.brightness).toBe(0.55)
    expect(right.pointerEvents).toBe("auto")
    expect(right.hidden).toBe(false)

    const left = cardTransform(-2)
    expect(left.translateX).toBe(-600)
    expect(left.rotateY).toBe(24)
    expect(left.opacity).toBe(0.34)
  })

  it("|offset| ≥ 3 完全离场：opacity 0 且 pointer-events none", () => {
    for (const offset of [3, -3, 5, -5]) {
      const t = cardTransform(offset)
      expect(t.opacity).toBe(0)
      expect(t.pointerEvents).toBe("none")
      expect(t.hidden).toBe(true)
      expect(t.style.pointerEvents).toBe("none")
      expect(t.scale).toBeLessThan(0.66)
    }
  })

  it("style.transform 内联值与数值字段一致，符号随 offset 翻转", () => {
    for (const offset of matrix) {
      const t = cardTransform(offset)
      expect(t.style.transform).toContain(`translate3d(${t.translateX}px, 0, ${t.translateZ}px)`)
      expect(t.style.transform).toContain(`rotateY(${t.rotateY}deg)`)
      expect(t.style.transform).toContain(`scale(${t.scale})`)
      expect(t.style.opacity).toBe(t.opacity)
      expect(t.style.zIndex).toBe(t.zIndex)
    }
    expect(cardTransform(1).translateX).toBe(-cardTransform(-1).translateX)
  })

  it("非有限值兜底为焦点态", () => {
    expect(cardTransform(Number.NaN).opacity).toBe(1)
    expect(cardTransform(Number.POSITIVE_INFINITY).translateX).toBe(0)
  })
})

describe("clampFocus / moveFocus / edgeFocus", () => {
  it("clampFocus 夹边", () => {
    expect(clampFocus(0, 9)).toBe(0)
    expect(clampFocus(4, 9)).toBe(4)
    expect(clampFocus(8, 9)).toBe(8)
    expect(clampFocus(-3, 9)).toBe(0)
    expect(clampFocus(99, 9)).toBe(8)
  })

  it("clampFocus 空列表返回 -1", () => {
    expect(clampFocus(0, 0)).toBe(-1)
    expect(clampFocus(2, -1)).toBe(-1)
  })

  it("moveFocus 默认首尾环绕", () => {
    expect(moveFocus(8, 1, 9)).toBe(0)
    expect(moveFocus(0, -1, 9)).toBe(8)
    expect(moveFocus(4, 1, 9)).toBe(5)
    expect(moveFocus(4, -1, 9)).toBe(3)
  })

  it("moveFocus 关闭环绕时夹边", () => {
    expect(moveFocus(8, 1, 9, false)).toBe(8)
    expect(moveFocus(0, -1, 9, false)).toBe(0)
    expect(moveFocus(0, 2, 9, false)).toBe(2)
  })

  it("moveFocus 空列表返回 -1", () => {
    expect(moveFocus(0, 1, 0)).toBe(-1)
  })

  it("edgeFocus Home / End", () => {
    expect(edgeFocus("home", 9)).toBe(0)
    expect(edgeFocus("end", 9)).toBe(8)
    expect(edgeFocus("end", 0)).toBe(-1)
    expect(edgeFocus("home", 1)).toBe(0)
  })
})

describe("shouldThrottleWheel", () => {
  it("首次滚轮放行", () => {
    expect(shouldThrottleWheel(0, 1000)).toBe(false)
    expect(shouldThrottleWheel(null, 1000)).toBe(false)
    expect(shouldThrottleWheel(undefined, 1000)).toBe(false)
  })

  it("窗口内（< 220ms）丢弃，窗口外放行", () => {
    expect(WHEEL_THROTTLE_MS).toBe(220)
    expect(shouldThrottleWheel(1000, 1100)).toBe(true)
    expect(shouldThrottleWheel(1000, 1219)).toBe(true)
    expect(shouldThrottleWheel(1000, 1220)).toBe(false)
    expect(shouldThrottleWheel(1000, 1400)).toBe(false)
  })

  it("时间戳回退视为新会话放行", () => {
    expect(shouldThrottleWheel(2000, 1500)).toBe(false)
  })

  it("非法时间戳丢弃", () => {
    expect(shouldThrottleWheel(1000, Number.NaN)).toBe(true)
  })
})

describe("shouldRenderImg", () => {
  it("cover_url 为 null / undefined / 空串时不渲染 img", () => {
    expect(shouldRenderImg(null)).toBe(false)
    expect(shouldRenderImg(undefined)).toBe(false)
    expect(shouldRenderImg("")).toBe(false)
    expect(shouldRenderImg("   ")).toBe(false)
  })

  it("占位串不渲染 img", () => {
    expect(shouldRenderImg("#")).toBe(false)
    expect(shouldRenderImg("null")).toBe(false)
    expect(shouldRenderImg("undefined")).toBe(false)
  })

  it("有值时才渲染 img", () => {
    expect(shouldRenderImg("/api/packs/pack-a/cover")).toBe(true)
    expect(shouldRenderImg("https://cdn.example.com/a.jpg")).toBe(true)
    expect(shouldRenderImg("  /api/packs/pack-a/cover  ")).toBe(true)
  })
})

describe("列表与信息派生", () => {
  it("sortPacks 按 manifest.order 升序，order 相同按 id", () => {
    const sorted = sortPacks([
      makePack("b", 5),
      makePack("a", 1),
      makePack("c", 3),
      makePack("d", 3),
    ])
    expect(sorted.map(p => p.id)).toEqual(["a", "c", "d", "b"])
  })

  it("sortPacks 不改原数组，缺 order 视为 0", () => {
    const input = [makePack("z", 2), { ...makePack("y", 0), manifest: { id: "y", name: "y" } }]
    const snapshot = input.slice()
    const sorted = sortPacks(input)
    expect(input).toEqual(snapshot)
    expect(sorted[0].id).toBe("y")
  })

  it("sortPacks 空/非法输入返回空数组", () => {
    expect(sortPacks(null)).toEqual([])
    expect(sortPacks(undefined)).toEqual([])
  })

  it("statsBadges 输出套装 / 单品 / 场景三枚徽章", () => {
    expect(statsBadges({ sets: 12, items: 86, scenes: 9 })).toEqual([
      { key: "sets", label: "12 套装" },
      { key: "items", label: "86 单品" },
      { key: "scenes", label: "9 场景" },
    ])
  })

  it("statsBadges 处理空包与缺失 stats", () => {
    expect(statsBadges({ sets: 0, items: 0, scenes: 0 })).toEqual([
      { key: "sets", label: "0 套装" },
      { key: "items", label: "0 单品" },
      { key: "scenes", label: "0 场景" },
    ])
    expect(statsBadges(null)).toEqual([])
  })

  it("packDisplayName / packSubtitle 兜底", () => {
    expect(packDisplayName(makePack("a", 1))).toBe("包 a")
    const unnamed = { ...makePack("fallback-id", 1), manifest: { id: "fallback-id", name: "  " } }
    expect(packDisplayName(unnamed as PackSummary)).toBe("fallback-id")
    expect(packSubtitle(makePack("a", 1))).toBeNull()
    const withSub = makePack("a", 1, {
      manifest: { id: "a", name: "A", subtitle: " 副标题 " },
    })
    expect(packSubtitle(withSub)).toBe("副标题")
    const withDesc = makePack("a", 1, {
      manifest: { id: "a", name: "A", description: "描述文案" },
    })
    expect(packSubtitle(withDesc)).toBe("描述文案")
  })

  it("ghostNumber 两位补零", () => {
    expect(ghostNumber(0)).toBe("01")
    expect(ghostNumber(8)).toBe("09")
    expect(ghostNumber(9)).toBe("10")
    expect(ghostNumber(-2)).toBe("01")
  })

  it("deriveLobbyStatus 优先级 error > loading > empty > ready", () => {
    expect(deriveLobbyStatus({ count: 3, loading: true, error: "boom" })).toBe("error")
    expect(deriveLobbyStatus({ count: 3, loading: true })).toBe("loading")
    expect(deriveLobbyStatus({ count: 0 })).toBe("empty")
    expect(deriveLobbyStatus({ count: 2 })).toBe("ready")
    expect(deriveLobbyStatus({ count: 2, error: "   " })).toBe("ready")
  })

  it("空态文案三件套非空且提示 mock 入口", () => {
    expect(LOBBY_EMPTY_COPY.title.length).toBeGreaterThan(0)
    expect(LOBBY_EMPTY_COPY.body.length).toBeGreaterThan(0)
    expect(LOBBY_EMPTY_COPY.hint).toContain("mockpacks")
  })

  it("packAriaLabel 含序号、名称与徽章", () => {
    const label = packAriaLabel(makePack("a", 1), 2, 9)
    expect(label).toContain("第 3 / 9 个插件包")
    expect(label).toContain("包 a")
    expect(label).toContain("1 套装")
  })
})
